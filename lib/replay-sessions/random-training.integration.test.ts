import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => {
  const { createDatabaseClient } = await import("@/lib/sqlite-client.mjs");
  const { createSqliteFixture } = await import("@/scripts/database/sqlite-test-fixture");
  return { prisma: createDatabaseClient({ datasourceUrl: `file:${createSqliteFixture("random-training")}` }), replayDatabaseQueryCount: () => null };
});

import { prisma } from "@/lib/db";
import { createContext } from "@/lib/ai/context";
import { POST as accountPOST } from "@/app/api/market-datasets/[id]/paper-session/route";
import { GET as historyGET } from "@/app/api/market-datasets/[id]/paper-session/history/route";
import { GET as locateGET } from "@/app/api/replay-sessions/[sessionId]/locate/route";
import { POST as orderPOST } from "@/app/api/market-datasets/[id]/paper-session/orders/route";
import { POST as advancePOST } from "@/app/api/market-datasets/[id]/replay/advance/route";
import { GET as progressGET } from "@/app/api/market-datasets/[id]/progress/route";
import { POST as drawingPOST, GET as drawingsGET } from "@/app/api/market-datasets/[id]/drawings/route";
import { GET as journalGET } from "@/app/api/market-datasets/[id]/paper-journal/route";
import { GET as exportGET } from "@/app/api/market-datasets/[id]/paper-journal/sessions/[sessionId]/export-data/route";
import { DEFAULT_TREND_LINE_STYLE } from "@/lib/market-replay/chart-drawings";
import { getPaperSessionSnapshot } from "@/lib/paper-trading/serialize";
import { createReplaySession } from "./service";
import { nextRandomRound, randomTrainingCandidate, selectRandomTrainingStart } from "./random-training";
import { loadReplayScope, runWithReplayScope } from "./scope";
import { randomWindowEnd } from "./random-window";

afterAll(() => prisma.$disconnect());

async function seed(id: string, timestamps: string[], symbol = "TEST") {
  const dataset = await prisma.marketDataset.create({ data: {
    id, name: id, symbol, timeframe: "1m", sourceIntervalSeconds: 60, timezone: "UTC", barCount: timestamps.length,
    startTime: new Date(timestamps[0]), endTime: new Date(timestamps.at(-1)!),
  } });
  await prisma.marketBar.createMany({ data: timestamps.map((stamp, sequence) => ({
    datasetId: id, sequence, timestamp: new Date(stamp), open: 100 + sequence,
    high: 102 + sequence, low: 99 + sequence, close: 101 + sequence,
  })) });
  return dataset;
}

describe("random training", () => {
  it("uses the Chicago trading date across midnight and DST, excludes edge dates and falls back only to a sole candidate", async () => {
    const dataset = await seed("cme", [
      "2026-03-06T15:00:00Z",
      "2026-03-08T22:00:00Z", "2026-03-09T01:00:00Z",
      "2026-03-09T22:00:00Z", "2026-03-10T13:30:00Z", "2026-03-10T15:00:00Z",
      "2026-03-11T13:30:00Z",
    ], "ES");
    await expect(selectRandomTrainingStart(prisma, dataset, "RTH", "2026-03-10")).resolves.toEqual({ tradingDay: "2026-03-10", sequence: 4 });
    await expect(selectRandomTrainingStart(prisma, dataset, "ETH", "2026-03-10")).resolves.toEqual({ tradingDay: "2026-03-09", sequence: 1 });
    const empty = await seed("empty", ["2026-03-06T15:00:00Z", "2026-03-08T22:00:00Z", "2026-03-11T13:30:00Z"], "ES");
    await expect(selectRandomTrainingStart(prisma, empty, "RTH")).rejects.toMatchObject({ code: "RANDOM_NO_DAYS" });
    const training = await createReplaySession(empty.id, { name: "One ETH day", mode: "RANDOM_TRAINING", playbackRate: 1, displayIntervalSeconds: 60, displaySession: "ETH" });
    await prisma.replayProgress.update({ where: { replaySessionId: training.id }, data: { displaySession: "RTH" } });
    const active = await loadReplayScope(training.id);
    const input = { expectedVersion: active.version, expectedProjectionId: active.projectionId, requestId: randomUUID() };
    const advanceRound = () => runWithReplayScope(active, () => nextRandomRound(input));
    await expect(advanceRound()).rejects.toMatchObject({ code: "RANDOM_NO_DAYS" });
    expect(await prisma.randomTrainingRound.count({ where: { replaySessionId: training.id } })).toBe(1);
    expect((await loadReplayScope(training.id)).projectionId).toBe(active.projectionId);
    await prisma.replayProgress.update({ where: { replaySessionId: training.id }, data: { displaySession: "ETH" } });
    await expect(advanceRound()).resolves.toMatchObject({ number: 2, tradingDay: "2026-03-09" });
    expect(randomTrainingCandidate([
      { tradingDay: "01", sequence: 1 }, { tradingDay: "02", sequence: 2 }, { tradingDay: "03", sequence: 3 }, { tradingDay: "04", sequence: 4 },
    ], undefined, count => count - 1)).toEqual({ tradingDay: "03", sequence: 3 });
  });

  it("retains one funded account and isolates later → earlier → later rounds, receipts, journal and drawings", async () => {
    const datasetId = "rounds";
    const dataset = await seed(datasetId, [1, 2, 3, 4].flatMap(day => [0, 1, 2].map(minute => `2026-12-0${day}T08:0${minute}:00Z`)));
    const { initializeWallet } = await import("@/lib/user-wallet/service");
    const user = await prisma.userProfile.create({ data: { nickname: "Random tester" } });
    await prisma.$transaction(tx => initializeWallet(tx, user.id));
    const options = { name: "Random", mode: "RANDOM_TRAINING" as const, playbackRate: 1, displayIntervalSeconds: 60, displaySession: "ETH" as const, userId: user.id };
    // Reroll the fixture's starting state deterministically when creation chose the earlier day.
    const session = await createReplaySession(datasetId, options);
    async function head() { return loadReplayScope(session.id); }
    const scope0 = await head();
    const first = await prisma.randomTrainingRound.findUniqueOrThrow({ where: { projectionId: scope0.projectionId } });
    if (first.tradingDay !== "2026-12-03") {
      await runWithReplayScope(scope0, () => nextRandomRound({ expectedVersion: scope0.version, expectedProjectionId: scope0.projectionId, requestId: randomUUID() }));
    }
    const context = { params: Promise.resolve({ id: datasetId }) };
    function request(projectionId: string, method: string, body?: unknown, query = "") {
      return new Request(`http://localhost/api?replaySessionId=${session.id}${query}`, {
        method, headers: { "content-type": "application/json", "X-Replay-Projection": projectionId },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }
    const snapshot = async () => runWithReplayScope(await head(), () => getPaperSessionSnapshot(datasetId));
    const advance = async () => {
      const progress = await prisma.replayProgress.findUniqueOrThrow({ where: { replaySessionId: session.id } });
      const response = await advancePOST(request((await head()).projectionId, "POST", {
        count: 1, sourceCount: true, displayIntervalSeconds: 60,
        expectedCurrentSequence: progress.currentSequence, expectedVersion: (await snapshot())?.session.version,
      }), context);
      expect(response.status, await response.text()).toBe(200);
    };
    const order = async (side: "BUY" | "SELL", executeAtCurrentClose = false) => {
      const response = await orderPOST(request((await head()).projectionId, "POST", {
        side, type: "MARKET", quantity: 1, reduceOnly: side === "SELL", executeAtCurrentClose, expectedVersion: (await snapshot())!.session.version,
      }), context);
      expect(response.status, await response.text()).toBe(201);
    };
    const payload = (scope: Awaited<ReturnType<typeof head>>) => ({ expectedVersion: scope.version, expectedProjectionId: scope.projectionId, requestId: randomUUID() });
    const rollover = async () => {
      const before = await head();
      const input = payload(before);
      const open = () => runWithReplayScope(before, () => nextRandomRound(input));
      const [a, b] = await Promise.all([open(), open()]);
      expect(a).toEqual(b);
      return a;
    };
    const created = await accountPOST(request((await head()).projectionId, "POST", { initialCapital: 1000, currency: "USDT", commissionBps: 10, slippageBps: 0 }), context);
    expect(created.status, await created.text()).toBe(201);
    const original = await head();
    await advance();
    await order("BUY");
    let active = await head();
    await expect(runWithReplayScope(active, () => nextRandomRound(payload(active)))).rejects.toMatchObject({ code: "RANDOM_NOT_FLAT" });
    await advance();
    active = await head();
    await expect(runWithReplayScope(active, () => nextRandomRound(payload(active)))).rejects.toMatchObject({ code: "RANDOM_NOT_FLAT" });
    await order("SELL", true);
    const roundBefore = await prisma.randomTrainingRound.findUniqueOrThrow({ where: { projectionId: original.projectionId } });
    const anchor = (sequence: number, minute: number) => ({ sourceSequence: sequence, timestamp: `2026-12-03T08:0${minute}:00Z`, price: 100 });
    const drawing = await drawingPOST(request(original.projectionId, "POST", {
      type: "TREND_LINE", geometry: { start: anchor(6, 0), end: anchor(7, 1) }, style: DEFAULT_TREND_LINE_STYLE,
    }), context);
    expect(drawing.status, await drawing.text()).toBe(201);
    const walletBefore = await prisma.userWalletEntry.findMany({ where: { userId: user.id } });
    const previous = await prisma.paperTradingSession.findUniqueOrThrow({ where: { projectionId: original.projectionId } });
    const earlier = await rollover();
    expect(earlier.tradingDay).toBe("2026-12-02");
    const current = await prisma.paperTradingSession.findUniqueOrThrow({ where: { projectionId: earlier.projectionId } });
    expect(current).toMatchObject({
      lastProcessedSequence: 2, initialCapital: previous.initialCapital, peakEquity: previous.peakEquity,
      totalFees: previous.totalFees, realizedPnl: previous.realizedPnl, journalSessionId: previous.journalSessionId,
    });
    expect(await prisma.userWalletEntry.findMany({ where: { userId: user.id } })).toEqual(walletBefore);
    expect(await prisma.userWalletAllocation.count({ where: { sessionId: session.id, projectionId: earlier.projectionId } })).toBe(1);
    expect((await orderPOST(request(original.projectionId, "POST", {}), context)).status).toBe(409);
    // The request can obtain the old scope before it waits for the database write slot.
    const queuedRead = await runWithReplayScope(original, () => progressGET(request(original.projectionId, "GET"), context));
    expect(queuedRead.status).toBe(409);
    expect(await prisma.replayProgress.findUnique({ where: { replaySessionId: session.id } })).toMatchObject({ currentSequence: 2 });
    const locateContext = { params: Promise.resolve({ sessionId: session.id }) };
    expect((await locateGET(request(original.projectionId, "GET", undefined, "&sequence=2"), locateContext)).status).toBe(409);
    const location = await locateGET(request(earlier.projectionId, "GET", undefined, "&sequence=2"), locateContext);
    expect(await location.json()).toMatchObject({ sequence: 2, maxSequence: 2 });
    const stats = async (projectionId: string, query = "") =>
      (await historyGET(request(projectionId, "GET", undefined, "&type=journal-stats" + query), context)).json();
    expect(await stats(earlier.projectionId)).toMatchObject({ tradeCount: 1 });
    const bound = (projectionId: string, query = "") => randomWindowEnd(new Request(`http://localhost/api?randomSessionId=${session.id}${query}`, {
      headers: { "X-Replay-Projection": projectionId },
    }), dataset);
    await expect(bound(earlier.projectionId)).resolves.toBe(2);
    await expect(bound(original.projectionId)).rejects.toMatchObject({ code: "SESSION_CONFLICT" });
    await expect(bound(original.projectionId, `&randomRound=${roundBefore.number}`)).resolves.toBe(7);
    expect(await (await drawingsGET(request(earlier.projectionId, "GET"), context)).json()).toEqual({ drawings: [] });
    const frozen = await (await drawingsGET(request(original.projectionId, "GET", undefined, `&randomRound=${roundBefore.number}`), context)).json();
    expect(frozen.drawings).toHaveLength(1);
    await advance(); await order("BUY"); await advance(); await order("SELL", true);
    const repeated = await rollover();
    expect(repeated.tradingDay).toBe("2026-12-03");
    await advance(); await order("BUY"); await advance(); await order("SELL", true);
    const history = await (await journalGET(request(repeated.projectionId, "GET", undefined, "&randomRound=0"), context)).json();
    expect(history.items.map((row: { no: number }) => row.no)).toEqual([1, 2, 3]);
    expect(history.items[0].openedAt).toBe(history.items[2].openedAt);
    expect(await stats(repeated.projectionId)).toMatchObject({ tradeCount: 3 });
    expect(await stats(earlier.projectionId, `&randomRound=${earlier.number}`)).toMatchObject({ tradeCount: 1 });
    const selected = await (await journalGET(request(earlier.projectionId, "GET", undefined, `&randomRound=${earlier.number}`), context)).json();
    expect(selected.items.map((row: { no: number }) => row.no)).toEqual([2]);
    expect(await prisma.userGrowthFact.count({ where: { userId: user.id, sessionId: session.id, type: "CYCLE" } })).toBe(3);
    const pdf = await (await exportGET(request(repeated.projectionId, "GET", undefined, "&randomRound=0"), {
      params: Promise.resolve({ id: datasetId, sessionId: previous.journalSessionId! }),
    })).json();
    expect(pdf.entries.map((row: { roundEndSequence: number }) => row.roundEndSequence)).toEqual([7, 4, 7]);
    const oldEntryId = history.items[0].id;
    const review = await createContext({ replaySessionId: session.id, projectionId: original.projectionId, entryId: oldEntryId });
    expect(review.entries.map(entry => entry.id)).toEqual([oldEntryId]);
    expect(review.endSequence).toBe(7);
    expect(review.charts[0].window.bars.at(-1)?.lastSequence).toBe(7);
    await expect(createContext({ replaySessionId: session.id, projectionId: repeated.projectionId, entryId: oldEntryId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.userWalletEntry.findMany({ where: { userId: user.id } })).toEqual(walletBefore);
  });
});
