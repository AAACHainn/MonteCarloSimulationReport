import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProtectiveExitControls } from "./use-protective-exit-controls";
import { positionProtectionKey } from "@/lib/paper-trading/protective-orders";
import type { PaperOrderData, PaperSessionSnapshot } from "@/lib/paper-trading/types";
import type { ProtectiveEditContext } from "./replay-chart-shared";

const rt = vi.hoisted(() => ({ index: 0, slots: [] as unknown[], effects: [] as Array<() => void> }));
vi.mock("react", () => ({
  useRef: (initial: unknown) => { const i = rt.index++; return rt.slots[i] ??= { current: initial }; },
  useState: (initial: unknown) => { const i = rt.index++; if (!(i in rt.slots)) rt.slots[i] = initial;
    return [rt.slots[i], (value: unknown) => { rt.slots[i] = typeof value === "function" ? (value as (old: unknown) => unknown)(rt.slots[i]) : value; }]; },
  useCallback: (fn: unknown, deps: unknown[]) => { const i = rt.index++; const old = rt.slots[i] as { value: unknown; deps: unknown[] } | undefined;
    if (!old || deps.some((d, n) => d !== old.deps[n])) rt.slots[i] = { value: fn, deps }; return (rt.slots[i] as { value: unknown }).value; },
  useEffect: (effect: () => void, deps: unknown[]) => { const i = rt.index++; const old = rt.slots[i] as unknown[] | undefined;
    if (!old || deps.some((d, n) => d !== old[n])) { rt.slots[i] = deps; rt.effects.push(effect); } },
}));
const target: PaperOrderData = { id: "target", side: "SELL", type: "LIMIT", price: 120, quantity: 10, status: "PENDING",
  riskAmount: null, stopLoss: null, takeProfit: null, reduceOnly: true, isProtective: true, ocoGroupId: "main",
  createdSequence: 0, activeFromSequence: 1, filledSequence: null, filledAt: null, filledPrice: null, cancelReason: null };
const snapshot = { session: { id: "account", netQuantity: 10, lastProcessedSequence: 3 }, activeOrders: [target], recentTrades: [] } as unknown as PaperSessionSnapshot;
const confirmed = (snapshot: PaperSessionSnapshot, sourceClose = 100): ProtectiveEditContext => ({ snapshot, sourceClose });
function setup() {
  const listeners = new Map<string, (event: { key: string; preventDefault: () => void }) => void>();
  vi.stubGlobal("window", { addEventListener: (name: string, fn: never) => listeners.set(name, fn), removeEventListener: vi.fn() });
  // Ordinary HTTP must not need crypto.randomUUID to create an exit.
  vi.stubGlobal("crypto", {});
  const capture = { held: false, setPointerCapture: vi.fn(() => { capture.held = true; }), hasPointerCapture: () => capture.held,
    releasePointerCapture: vi.fn(() => { capture.held = false; }) };
  const core = {
    visibilityScope: "scope", readOnly: false, paperBusy: false, entryCheckOpen: false, draft: null, paperSnapshot: snapshot,
    onCreatePartialExit: vi.fn(async () => true), onPrepareProtectiveEdit: vi.fn(async () => confirmed(snapshot)),
    onAttachPositionProtection: vi.fn(async () => true),
    onOrderPriceChangeRef: { current: vi.fn(async () => true) }, setProtectiveEditing: vi.fn(), setContextMenu: vi.fn(),
    currentPrice: 100, protectiveSourceBar: { sequence: 3, close: 100 }, priceTickSize: 1,
    containerRef: { current: { getBoundingClientRect: () => ({ left: 0, right: 500, top: 0, height: 200 }) } },
    candleRef: { current: { coordinateToPrice: (y: number) => 200 - y } }, chartRef: { current: { panes: () => [{ getHeight: () => 200 }] } },
  };
  const RenderHook = () => { rt.index = 0; const result = useProtectiveExitControls(core as unknown as Parameters<typeof useProtectiveExitControls>[0]); rt.effects.splice(0).forEach(effect => effect()); return result; };
  const event = (y: number, x = 100) => ({ pointerId: 1, button: 0, clientX: x, clientY: y, currentTarget: capture, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as Parameters<ReturnType<typeof RenderHook>["begin"]>[0];
  return { core, listeners, capture, render: RenderHook, event };
}
beforeEach(() => { rt.index = 0; rt.slots = []; rt.effects = []; });
afterEach(() => vi.unstubAllGlobals());

describe("chart partial exit controls", () => {
  it("pauses and synchronizes before opening settings", async () => {
    const s = setup(); await s.render().openSettings("target");
    expect(s.core.onPrepareProtectiveEdit).toHaveBeenCalledOnce();
    expect(s.render().selection).toMatchObject({ order: target, creating: false });
  });
  it("creates half the remaining position by dragging the TP handle, without moving its source", async () => {
    const s = setup(); let view = s.render(); view.begin(s.event(80), "target"); view.move(s.event(90));
    expect(s.render().preview).toMatchObject({ price: 110, quantity: 5, valid: true });
    view = s.render(); await view.end(s.event(90));
    expect(s.core.onCreatePartialExit).toHaveBeenCalledWith({ sourceOrderId: "target", price: 110, quantity: 5 });
    expect(target.price).toBe(120);
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
    expect(s.capture.held).toBe(false);
    expect(s.render().preview).toBeNull();
  });
  it("uses the confirmed remaining quantity when an in-flight advance completes during the pause", async () => {
    const s = setup(); s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed({ ...snapshot, session: { ...snapshot.session, netQuantity: 6 } }));
    const view = s.render(); view.begin(s.event(80), "target"); view.move(s.event(90)); await view.end(s.event(90));
    expect(s.core.onCreatePartialExit).toHaveBeenCalledWith(expect.objectContaining({ quantity: 3 }));
  });
  it("opens settings for a click with only small pointer movement", async () => {
    const s = setup(); const view = s.render(); view.begin(s.event(80), "target"); view.move(s.event(83)); await view.end(s.event(83));
    expect(s.core.onCreatePartialExit).not.toHaveBeenCalled();
    expect(s.render().selection).not.toBeNull();
  });
  it("cancels an unfinished drag with Escape or pointer cancellation", async () => {
    for (const how of ["Escape", "pointer"]) {
      rt.index = 0; rt.slots = []; rt.effects = [];
      const s = setup(); const view = s.render(); view.begin(s.event(80), "target"); view.move(s.event(90));
      if (how === "Escape") s.listeners.get("keydown")!({ key: "Escape", preventDefault: vi.fn() }); else view.cancel();
      await view.end(s.event(90));
      expect(s.core.onCreatePartialExit).not.toHaveBeenCalled();
      expect(s.render().preview).toBeNull();
    }
  });
  it.each([110, 250])("does not create an exit at an invalid price or outside the chart: %s", async y => {
    const s = setup(); const view = s.render(); view.begin(s.event(80), "target"); view.move(s.event(y)); await view.end(s.event(y));
    expect(s.core.onCreatePartialExit).not.toHaveBeenCalled();
  });
  it("cancels stale drags on a session switch", async () => {
    const s = setup(); const view = s.render(); view.begin(s.event(80), "target"); view.move(s.event(90));
    s.core.visibilityScope = "other-session"; s.render(); await view.end(s.event(90));
    expect(s.core.onCreatePartialExit).not.toHaveBeenCalled();
    expect(s.render().selection).toBeNull();
  });
  it.each(["readOnly", "paperBusy", "entryCheckOpen"] as const)("blocks protected interactions while %s", async key => {
    const s = setup(); s.core[key] = true; const view = s.render(); view.begin(s.event(80), "target"); await view.openSettings("target");
    expect(s.core.onPrepareProtectiveEdit).not.toHaveBeenCalled();
    expect(s.core.onCreatePartialExit).not.toHaveBeenCalled();
  });
  it("saves quantity mode changes and creates precise partial exits from the settings window", async () => {
    const s = setup(); await s.render().openSettings("target");
    await s.render().save({ price: 120, quantityMode: "FIXED", quantity: 4 });
    expect(s.core.onOrderPriceChangeRef.current).toHaveBeenCalledWith("target", { price: 120, quantityMode: "FIXED", quantity: 4 });
    s.render().add(); await s.render().save({ price: 110, quantityMode: "FIXED", quantity: 3 });
    expect(s.core.onCreatePartialExit).toHaveBeenCalledWith({ sourceOrderId: "target", price: 110, quantity: 3 });
  });
});

describe("adding protection from entry and position labels", () => {
  const pending = { ...target, id: "entry", side: "SELL", price: 110, quantity: 2,
    isProtective: false, reduceOnly: false, ocoGroupId: null, stopLoss: 119 } satisfies PaperOrderData;
  const entrySnapshot = { ...snapshot, activeOrders: [pending] };
  const trade = { id: "open-trade", side: "LONG", status: "OPEN", openedSequence: 2, openedAt: "2026-11-01T00:00:00Z",
    closedAt: null, closedSequence: null, grossPnl: 0, fees: 0, plannedRisk: null } as const;
  const holding: PaperSessionSnapshot = { ...snapshot, session: { ...snapshot.session, version: 4, averageEntryPrice: 90, activeCycleKey: "cycle" },
    activeOrders: [], recentTrades: [trade] };
  const entrySource = { kind: "pending", orderId: pending.id, field: "takeProfit" } as const;
  const holdingSource = { kind: "position", positionKey: positionProtectionKey(holding), field: "stopLoss" } as const;

  it("uses the pending entry price for a short target and retains the existing stop", async () => {
    const s = setup(); s.core.paperSnapshot = entrySnapshot; s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed(entrySnapshot));
    const view = s.render(); view.begin(s.event(90), entrySource); view.move(s.event(95));
    expect(s.render().preview).toBeNull();
    view.move(s.event(96));
    expect(s.render().preview).toMatchObject({ price: 104, quantity: 2, valid: true, stop: false });
    await view.end(s.event(97));
    expect(s.core.onOrderPriceChangeRef.current).toHaveBeenCalledWith("entry", { takeProfit: 103, attachProtection: "takeProfit" });
    expect(s.core.onCreatePartialExit).not.toHaveBeenCalled();
  });

  it("rejects an invalid pending price and an order whose protection was set during synchronization", async () => {
    const s = setup(); s.core.paperSnapshot = entrySnapshot; s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed(entrySnapshot));
    let view = s.render(); view.begin(s.event(90), entrySource); view.move(s.event(80)); await view.end(s.event(80));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
    view = s.render(); view.begin(s.event(90), entrySource); view.move(s.event(105)); await view.end(s.event(105, 600));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
    s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed({ ...entrySnapshot, activeOrders: [{ ...pending, takeProfit: 95 }] }));
    view = s.render(); view.begin(s.event(90), entrySource); view.move(s.event(105)); await view.end(s.event(105));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
  });

  it("creates full-position protection relative to the current price, including a profitable stop", async () => {
    const s = setup(); s.core.paperSnapshot = holding; s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed(holding));
    const view = s.render(); view.begin(s.event(110), holdingSource); view.move(s.event(102));
    expect(s.render().preview).toMatchObject({ price: 98, quantity: 10, valid: true, stop: true });
    await view.end(s.event(102));
    expect(s.core.onAttachPositionProtection).toHaveBeenCalledWith({ field: "stopLoss", price: 98, expectedVersion: 4 });
  });

  it("uses the synchronized source close and version when a drop follows an in-flight advance", async () => {
    const s = setup(); s.core.paperSnapshot = holding;
    const ready = Promise.withResolvers<ProtectiveEditContext>();
    s.core.onPrepareProtectiveEdit.mockReturnValue(ready.promise);
    const view = s.render(); view.begin(s.event(110), holdingSource); view.move(s.event(98));
    expect(s.render().preview).toMatchObject({ price: 102, valid: false });
    const drop = view.end(s.event(98));
    ready.resolve(confirmed({ ...holding, session: { ...holding.session, version: 5, lastProcessedSequence: 4 } }, 105));
    await drop;
    expect(s.core.onAttachPositionProtection).toHaveBeenCalledWith({ field: "stopLoss", price: 102, expectedVersion: 5 });
  });

  it("shows a valid preview after synchronization even if the display candle is stale", async () => {
    const s = setup(); s.core.paperSnapshot = holding;
    const ready = Promise.withResolvers<ProtectiveEditContext>();
    s.core.onPrepareProtectiveEdit.mockReturnValue(ready.promise);
    const view = s.render(); view.begin(s.event(110), holdingSource); view.move(s.event(98));
    ready.resolve(confirmed(holding, 105));
    await vi.waitFor(() => expect(s.render().preview).toMatchObject({ price: 102, valid: true }));
    view.cancel();
  });

  it("does not retarget a position after a reversal and return to the original side", async () => {
    const s = setup(); s.core.paperSnapshot = holding;
    s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed({ ...holding, session: { ...holding.session, version: 5 },
      recentTrades: [{ ...trade, id: "reversed-back" }] }));
    const view = s.render(); view.begin(s.event(110), holdingSource); view.move(s.event(102)); await view.end(s.event(102));
    expect(s.core.onAttachPositionProtection).not.toHaveBeenCalled();
  });

  it("uses the synchronized source close and version in the position price dialog", async () => {
    const s = setup(); s.core.paperSnapshot = holding;
    s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed({ ...holding, session: { ...holding.session, version: 5 } }, 105));
    await s.render().openSettings(holdingSource);
    expect(s.render().attachmentExit?.validPrice(102)).toBe(true);
    expect(await s.render().saveAttachment(102)).toBe(true);
    expect(s.core.onAttachPositionProtection).toHaveBeenCalledWith({ field: "stopLoss", price: 102, expectedVersion: 5 });
  });

  it("keeps replay paused if pointer capture ends while a drop is synchronizing", async () => {
    const s = setup(); s.core.paperSnapshot = holding;
    const ready = Promise.withResolvers<ProtectiveEditContext>();
    s.core.onPrepareProtectiveEdit.mockReturnValue(ready.promise);
    const view = s.render(); view.begin(s.event(110), holdingSource); view.move(s.event(102));
    const drop = view.end(s.event(102));
    s.core.setProtectiveEditing.mockClear();
    view.cancel();
    expect(s.core.setProtectiveEditing).not.toHaveBeenCalled();
    ready.resolve(confirmed(holding));
    await drop;
    expect(s.core.onAttachPositionProtection).toHaveBeenCalledOnce();
    expect(s.core.setProtectiveEditing).toHaveBeenLastCalledWith(false);
  });

  it("supports entering the attachment price from a keyboard-opened settings dialog", async () => {
    const s = setup(); s.core.paperSnapshot = entrySnapshot; s.core.onPrepareProtectiveEdit.mockResolvedValue(confirmed(entrySnapshot));
    await s.render().openSettings(entrySource);
    expect(s.render().attachment).toMatchObject({ source: entrySource });
    expect(await s.render().saveAttachment(115)).toBe(false);
    expect(await s.render().saveAttachment(105)).toBe(true);
    expect(s.core.onOrderPriceChangeRef.current).toHaveBeenCalledOnce();
  });
});
