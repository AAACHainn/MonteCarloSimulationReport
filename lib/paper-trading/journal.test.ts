import { describe, expect, it } from "vitest";
import { formatJournalTotal } from "@/lib/format";
import { advancePaperTrading } from "./engine";
import { calculateReplayJournalSummary, calculateReplayJournalTrainingStats, closeLotsFifo, serializeReplayJournalEntry } from "./journal";
import type { PaperJournalContext, PaperOrderData, PaperPositionLotData, PaperSessionState } from "./types";

const context: PaperJournalContext = {
  abrValue: 2,
  abrLength: 8,
  displayIntervalSeconds: 300,
  displaySession: "ETH",
  displayUtcOffsetMinutes: 480,
  priceTickSize: 0.25,
};

const state: PaperSessionState = {
  id: "session", datasetId: "dataset", initialCapital: 10_000, currency: "USD",
  commissionBps: 0, slippageBps: 0, lastProcessedSequence: -1,
  netQuantity: 0, averageEntryPrice: null, realizedPnl: 0, totalFees: 0,
  totalSlippage: 0, peakEquity: 10_000, maxDrawdown: 0, version: 1,
};

function order(values: Partial<PaperOrderData> = {}): PaperOrderData {
  return {
    id: "entry", side: "BUY", type: "LIMIT", status: "PENDING", quantity: 1,
    riskAmount: 5, price: 100, stopLoss: 95, takeProfit: 104, reduceOnly: false,
    isProtective: false, ocoGroupId: null, createdSequence: -1, activeFromSequence: 0,
    filledSequence: null, filledAt: null, filledPrice: null, cancelReason: null, ...values,
  };
}

function ids() {
  let value = 0;
  return () => `id-${value++}`;
}

describe("paper replay journal", () => {
  it("counts every FIFO close pairing, including partial exits and breakeven entries", () => {
    const stats = calculateReplayJournalTrainingStats([
      { gainLoss: 4, priceTickSize: 0.25, quantity: 1 },
      { gainLoss: 2, priceTickSize: 0.25, quantity: 1 },
      { gainLoss: 0, priceTickSize: 0.25, quantity: 1 },
      { gainLoss: -3, priceTickSize: 0.25, quantity: 1 },
      { gainLoss: -1, priceTickSize: 0.25, quantity: 1 },
    ]);
    expect(stats).toMatchObject({
      tradeCount: 5, winningTradeCount: 2, losingTradeCount: 2, breakEvenTradeCount: 1,
      winRate: 40, averageWinPoints: 3, averageLossPoints: -2,
      maxConsecutiveWins: 2, maxConsecutiveLosses: 2,
    });
    expect(stats.points.at(-1)).toEqual({ tradeNumber: 5, cumulativePoints: 2 });
  });
  it("weights monetary statistics by each FIFO pairing quantity without changing point-based metrics", () => {
    const stats = calculateReplayJournalTrainingStats([
      { gainLoss: 4, priceTickSize: 0.25, quantity: 5 },
      { gainLoss: 2, priceTickSize: 0.25, quantity: 2 },
      { gainLoss: 0, priceTickSize: 0.25, quantity: 100 },
      { gainLoss: -3, priceTickSize: 0.25, quantity: 0.5 },
      { gainLoss: -1, priceTickSize: 0.25, quantity: 10 },
    ]);
    expect(stats).toMatchObject({
      averageWin: 12, averageLoss: -5.75,
      tradeCount: 5, winRate: 40, actualProfitLossRatio: 1.5,
      maxConsecutiveWins: 2, maxConsecutiveLosses: 2,
      averageWinPoints: 3, averageLossPoints: -2,
    });
    expect(stats.pnlCurve).toEqual([
      { tradeNumber: 0, cumulativePnl: 0 },
      { tradeNumber: 1, cumulativePnl: 20 },
      { tradeNumber: 2, cumulativePnl: 24 },
      { tradeNumber: 3, cumulativePnl: 24 },
      { tradeNumber: 4, cumulativePnl: 22.5 },
      { tradeNumber: 5, cumulativePnl: 12.5 },
    ]);
    expect(calculateReplayJournalTrainingStats([])).toMatchObject({
      averageWin: 0, averageLoss: 0, pnlCurve: [{ tradeNumber: 0, cumulativePnl: 0 }],
    });
  });
  it("weights full-session profit and loss by FIFO quantity without weighting win rate", () => {
    const summary = calculateReplayJournalSummary([
      { gainLoss: 10, priceTickSize: 0.01, quantity: 10 },
      { gainLoss: -10, priceTickSize: 0.01, quantity: 5 },
      { gainLoss: 4, priceTickSize: 0.01, quantity: 0.5 },
      { gainLoss: -3, priceTickSize: 0.01, quantity: 0.5 },
      { gainLoss: 0, priceTickSize: 0.01, quantity: 100 },
    ]);
    expect(summary).toEqual({
      tradeCount: 5, winningTradeCount: 2, losingTradeCount: 2, breakEvenTradeCount: 1, winRate: 40,
      totalProfit: 102, totalLoss: 51.5, actualProfitLossRatio: 102 / 51.5,
    });
  });

  it("returns no actual profit-loss ratio when the session has no losses", () => {
    expect(calculateReplayJournalSummary([
      { gainLoss: 3, priceTickSize: 0.01, quantity: 0.5 },
      { gainLoss: 0, priceTickSize: 0.01, quantity: 10 },
    ])).toEqual({
      tradeCount: 2,
      winningTradeCount: 1,
      losingTradeCount: 0,
      breakEvenTradeCount: 1,
      winRate: 50,
      totalProfit: 1.5,
      totalLoss: 0,
      actualProfitLossRatio: null,
    });
  });

  it("distinguishes a small gross loss from zero without rounding the ratio inputs", () => {
    const summary = calculateReplayJournalSummary([
      { gainLoss: 0.1, priceTickSize: 0.01, quantity: 0.1 },
      { gainLoss: -0.01, priceTickSize: 0.01, quantity: 0.1 },
    ]);
    expect(formatJournalTotal(summary.totalProfit, "USDT")).toBe("0.01 USDT");
    expect(formatJournalTotal(summary.totalLoss, "USDT")).toBe("< 0.01 USDT");
    expect(summary.actualProfitLossRatio).toBeCloseTo(10);
    expect(formatJournalTotal(0, "USDT")).toBe("0.00 USDT");
    expect(formatJournalTotal(0.005, "USDT")).toBe("0.01 USDT");
  });

  it.each(["MARKET", "LIMIT", "STOP"] as const)("keeps the %s entry order type on a new lot", (type) => {
    const result = advancePaperTrading({
      state,
      orders: [order({ type, price: type === "MARKET" ? null : 100, takeProfit: null })],
      bar: { sequence: 0, timestamp: "2026-09-01T00:00:00.000Z", open: 100, high: 101, low: 99, close: 100, volume: null },
      makeId: ids(),
      journalContext: context,
    });
    expect(result.lots).toMatchObject([{ entryOrderType: type }]);
  });

  it("tracks only the adverse path after entry and closes on the same bar", () => {
    const result = advancePaperTrading({
      state,
      orders: [order()],
      bar: { sequence: 0, timestamp: "2026-09-01T00:00:00.000Z", open: 102, high: 106, low: 99, close: 105, volume: null },
      makeId: ids(),
      journalContext: context,
    });
    expect(result.journalEntries).toHaveLength(1);
    expect(result.journalEntries[0]).toMatchObject({
      direction: "LONG", entryPrice: 100, exitPrice: 104,
      entryOrderType: "LIMIT", initialStopPrice: 95, initialRisk: 5, actualRisk: 1, gainLoss: 4,
      abrValue: 2, abrLength: 8, displayIntervalSeconds: 300,
    });
    expect(result.lots).toHaveLength(0);
  });

  it("matches partial exits against entry lots FIFO", () => {
    const lot = (id: string, sequence: number, quantity: number): PaperPositionLotData => ({
      ...context, id, entryFillId: `fill-${id}`, side: "LONG", openedSequence: sequence,
      openedAt: `2026-09-01T00:00:0${sequence}.000Z`, entryPrice: 100 + sequence,
      entryOrderType: "LIMIT", initialStopPrice: 95,
      initialQuantity: quantity, remainingQuantity: quantity, initialRisk: 5, actualRisk: 2,
    });
    const result = closeLotsFifo([lot("first", 0, 2), lot("second", 1, 2)], 3, {
      fillId: "exit", sequence: 5, timestamp: "2026-09-01T00:00:05.000Z", price: 105,
    });
    expect(result.entries.map((entry) => [entry.lotId, entry.quantity])).toEqual([["first", 2], ["second", 1]]);
    expect(result.lots).toMatchObject([{ id: "second", remainingQuantity: 1 }]);
  });

  it("uses actual risk for missing iRisk and tick only for zero-risk RR denominators", () => {
    const base = {
      id: "entry", no: 3, accountNo: 1, journalSessionId: "journal", lotId: "lot", direction: "LONG",
      quantity: 1, openedSequence: 0, openedAt: new Date("2026-09-01T00:00:00Z"),
      closedSequence: 1, closedAt: new Date("2026-09-01T00:01:00Z"), entryPrice: 100,
      entryOrderType: null, exitPrice: 101, initialStopPrice: null, abrValue: 2, abrLength: 8, displayIntervalSeconds: 300,
      displaySession: "ETH", displayUtcOffsetMinutes: 480, priceTickSize: 0.25,
      initialRisk: 0, actualRisk: 0, gainLoss: 1,
      journalSession: { archivedAt: null },
    } as const;
    const serialized = serializeReplayJournalEntry(base);
    expect(serialized).toMatchObject({
      no: 1, globalNo: 3,
      result: "W", initialRiskAbr: 0, actualRiskAbr: 0,
      actualInitialRiskRatio: null,
      initialRiskRr: 4, actualRiskRr: 4, abrRr: 0.5,
    });
  });

  it("returns dashes through null ratios when ABR is unavailable", () => {
    const serialized = serializeReplayJournalEntry({
      id: "entry", no: 3, accountNo: 1, journalSessionId: "journal", lotId: "lot", direction: "SHORT",
      quantity: 1, openedSequence: 0, openedAt: new Date("2026-09-01T00:00:00Z"),
      closedSequence: 1, closedAt: new Date("2026-09-01T00:01:00Z"), entryPrice: 100,
      entryOrderType: "STOP", exitPrice: 100, initialStopPrice: 101, abrValue: null, abrLength: 8, displayIntervalSeconds: 300,
      displaySession: "ETH", displayUtcOffsetMinutes: 0, priceTickSize: 0.25,
      initialRisk: 1, actualRisk: 0, gainLoss: 0, journalSession: { archivedAt: null },
    });
    expect(serialized).toMatchObject({ result: "BE", initialRiskAbr: null, actualRiskAbr: null, abrRr: null });
  });

  it("serializes the selected Setup and keeps legacy entries unassigned", () => {
    const base = {
      id: "entry", no: 3, accountNo: 1, journalSessionId: "journal", lotId: "lot", direction: "LONG",
      quantity: 1, openedSequence: 0, openedAt: new Date("2026-09-01T00:00:00Z"),
      closedSequence: 1, closedAt: new Date("2026-09-01T00:01:00Z"), entryPrice: 100,
      entryOrderType: "MARKET", exitPrice: 101, initialStopPrice: 99, abrValue: 2, abrLength: 8,
      displayIntervalSeconds: 300, displaySession: "ETH", displayUtcOffsetMinutes: 0,
      priceTickSize: 0.25, initialRisk: 1, actualRisk: 1, gainLoss: 1,
      journalSession: { archivedAt: null },
    } as const;
    expect(serializeReplayJournalEntry({
      ...base,
      setupOptionId: "setup-1",
      setupOption: { name: "Opening Range Breakout" },
    })).toMatchObject({
      setupOptionId: "setup-1",
      setupOption: { name: "Opening Range Breakout" },
    });
    expect(serializeReplayJournalEntry(base)).toMatchObject({ setupOptionId: null, setupOption: null });
  });

  it("calculates aRisk / iRisk and serializes multiple trade reasons", () => {
    const serialized = serializeReplayJournalEntry({
      id: "entry", no: 3, accountNo: 1, journalSessionId: "journal", lotId: "lot", direction: "LONG",
      quantity: 1, openedSequence: 0, openedAt: new Date("2026-09-01T00:00:00Z"),
      closedSequence: 1, closedAt: new Date("2026-09-01T00:01:00Z"), entryPrice: 100,
      entryOrderType: "LIMIT", exitPrice: 102, initialStopPrice: 96, abrValue: 2, abrLength: 8,
      displayIntervalSeconds: 300, displaySession: "ETH", displayUtcOffsetMinutes: 0,
      priceTickSize: 0.25, initialRisk: 4, actualRisk: 3, gainLoss: 2,
      tradeReasons: [{ id: "reason-2", name: "回踩" }, { id: "reason-1", name: "突破" }],
      journalSession: { archivedAt: null },
    });
    expect(serialized).toMatchObject({
      actualInitialRiskRatio: 0.75,
      tradeReasons: [{ id: "reason-2", name: "回踩" }, { id: "reason-1", name: "突破" }],
    });
  });

  it("waits for a legacy untracked position to flatten before starting journal lots", () => {
    const legacyState = { ...state, netQuantity: 1, averageEntryPrice: 100 };
    const add = advancePaperTrading({
      state: legacyState,
      orders: [order({ id: "legacy-add", quantity: 1, takeProfit: null })],
      bar: { sequence: 0, timestamp: "2026-09-01T00:00:00.000Z", open: 100, high: 101, low: 99, close: 100, volume: null },
      makeId: ids(),
      journalContext: context,
    });
    expect(add.lots).toHaveLength(0);
    expect(add.journalEntries).toHaveLength(0);

    const reverse = advancePaperTrading({
      state: { ...add.state, lastProcessedSequence: 0 },
      lots: add.lots,
      orders: [order({ id: "legacy-reverse", side: "SELL", quantity: 3, price: 100, stopLoss: 105, takeProfit: null })],
      bar: { sequence: 1, timestamp: "2026-09-01T00:01:00.000Z", open: 100, high: 101, low: 99, close: 100, volume: null },
      makeId: ids(),
      journalContext: context,
    });
    expect(reverse.journalEntries).toHaveLength(0);
    expect(reverse.lots).toMatchObject([{ side: "SHORT", remainingQuantity: 1 }]);
  });
});
