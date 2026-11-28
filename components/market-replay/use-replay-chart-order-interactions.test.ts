import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReplayChartOrderInteractions } from "./use-replay-chart-order-interactions";
import type { ProtectiveEditContext } from "./replay-chart-shared";
vi.mock("react", () => ({ useEffect: (work: () => unknown) => work(), useRef: (value: unknown) => ({ current: value }) }));

function setup(prepare?: () => Promise<ProtectiveEditContext | null>) {
  const events = new Map<string, (event: unknown) => void | Promise<void>>();
  const keys = new Map<string, (event: unknown) => void>();
  vi.stubGlobal("window", { addEventListener: (name: string, fn: never) => keys.set(name, fn), removeEventListener: vi.fn() });
  const target = { key: "exit", price: 110, kind: "order", field: "price", orderId: "exit", rReference: { side: "BUY", entryPrice: 100, unitRisk: 5 } };
  let options = { price: 110, title: "TP1 · 4 份 · 2.00R" };
  let actions = [{ key: "exit", price: 110, y: 90, label: "4 份 · 2.00R" }];
  const line = { options: () => options, applyOptions: vi.fn(next => { options = { ...options, ...next }; }) };
  const ref = <T,>(current: T) => ({ current });
  const core = {
    containerRef: ref({ getBoundingClientRect: () => ({ top: 0 }) }),
    interactionRef: ref({ addEventListener: (name: string, fn: never) => events.set(name, fn), removeEventListener: vi.fn(), setPointerCapture: vi.fn() }),
    chartRef: ref(null), candleRef: ref({ priceToCoordinate: (price: number) => 200 - price, coordinateToPrice: (y: number) => 200 - y }),
    priceLinesRef: ref(new Map([["exit", line]])), lineTargetsRef: ref(new Map([["exit", target]])),
    lineActionsRef: ref(actions), measurementArmedRef: ref(false), drawingToolRef: ref(null), drawingDraftRef: ref(null),
    drawingPreviewRef: ref(null), measurementRef: ref(null), readOnly: false, paperBusy: false, entryCheckOpen: false, priceTickSize: 1,
    setAbrTooltip: vi.fn(), setContextMenu: vi.fn(), setChartCursor: vi.fn(), syncLineActionCoordinates: vi.fn(),
    visibilityScope: "chart", onPrepareProtectiveEdit: prepare, setProtectiveEditing: vi.fn(),
    onOrderPriceChangeRef: ref(vi.fn(async () => true)), setLineActions: (update: (old: typeof actions) => typeof actions) => { actions = update(actions); },
  };
  const RenderHook = () => useReplayChartOrderInteractions(core as unknown as Parameters<typeof useReplayChartOrderInteractions>[0], {} as Parameters<typeof useReplayChartOrderInteractions>[1]);
  RenderHook();
  const event = (y: number, button = false) => ({ clientY: y, pointerId: 1, button: 0, shiftKey: false, preventDefault: vi.fn(),
    target: { closest: (selector: string) => selector === "[data-line-drag-key]" ? { dataset: { lineDragKey: "exit" } } : button ? {} : null } });
  return { events, keys, event, line, core, options: () => options, actions: () => actions };
}

function confirmedOrder(price: number, version: number) {
  return { snapshot: { session: { version }, activeOrders: [{ id: "exit", price }] }, sourceClose: 100 } as unknown as ProtectiveEditContext;
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("moving existing order lines", () => {
  it("moves relative to the actual price when the badge was separated from a nearby line", () => {
    const s = setup();
    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(134));
    s.events.get("pointerup")!(s.event(134));
    expect(s.core.onOrderPriceChangeRef.current).toHaveBeenCalledWith("exit", { price: 100 }, undefined);
    expect(s.options().price).toBe(100);
    expect(s.actions()[0]).toMatchObject({ price: 100, y: 100 });
    expect(s.actions()[0].label).toContain("4 份");
  });
  it("restores the original price and label on pointer cancellation", () => {
    const s = setup(); s.events.get("pointerdown")!(s.event(124)); s.events.get("pointermove")!(s.event(134)); s.events.get("pointercancel")!(s.event(134));
    expect(s.options()).toEqual({ price: 110, title: "TP1 · 4 份 · 2.00R" });
    expect(s.actions()[0].label).toBe("4 份 · 2.00R");
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
  });
  it.each([false, new Error("offline")])("restores the confirmed chart and badge price after a failed update (%s)", async (failure) => {
    const s = setup();
    if (failure instanceof Error) s.core.onOrderPriceChangeRef.current.mockRejectedValueOnce(failure);
    else s.core.onOrderPriceChangeRef.current.mockResolvedValueOnce(failure);
    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(134));
    expect(s.actions()[0].price).toBe(100);
    await s.events.get("pointerup")!(s.event(134));
    expect(s.options()).toEqual({ price: 110, title: "TP1 · 4 份 · 2.00R" });
    expect(s.actions()[0]).toMatchObject({ price: 110, y: 90, label: "4 份 · 2.00R" });
  });
  it("keeps a price confirmed by a refreshed order snapshot while the update was in flight", async () => {
    const s = setup();
    const result = Promise.withResolvers<boolean>();
    s.core.onOrderPriceChangeRef.current.mockReturnValueOnce(result.promise);
    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(134));
    const submission = s.events.get("pointerup")!(s.event(134));

    const confirmed = { ...s.core.lineTargetsRef.current.get("exit")!, price: 115 };
    s.core.lineTargetsRef.current.set("exit", confirmed);
    s.line.applyOptions({ price: 115, title: "TP1 · 4 份 · 3.00R" });
    s.core.setLineActions(actions => actions.map(action => ({ ...action, price: 115, y: 85, label: "4 份 · 3.00R" })));
    result.resolve(false);
    await submission;

    expect(s.options().price).toBe(115);
    expect(s.actions()[0]).toMatchObject({ price: 115, y: 85, label: "4 份 · 3.00R" });
  });
  it("leaves a newer preview on the same order intact when an earlier update fails", async () => {
    const s = setup();
    const first = Promise.withResolvers<boolean>();
    s.core.onOrderPriceChangeRef.current.mockReturnValueOnce(first.promise);
    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(134));
    const submission = s.events.get("pointerup")!(s.event(134));

    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(139));
    first.resolve(false);
    await submission;

    expect(s.options().price).toBe(95);
    expect(s.actions()[0].price).toBe(95);
  });
  it("does not move an order when interacting with its TP/SL or settings buttons", () => {
    const s = setup(); s.events.get("pointerdown")!(s.event(124, true)); s.events.get("pointermove")!(s.event(134)); s.events.get("pointerup")!(s.event(134));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
  });

  it("pauses on drag, rebinds an unchanged order after synchronization, and saves the release price", async () => {
    const ready = Promise.withResolvers<ProtectiveEditContext>();
    const prepare = vi.fn(() => ready.promise);
    const s = setup(prepare);
    s.events.get("pointerdown")!(s.event(124));
    expect(prepare).not.toHaveBeenCalled();
    s.events.get("pointermove")!(s.event(134));
    expect(prepare).toHaveBeenCalledOnce();
    expect(s.core.setProtectiveEditing).toHaveBeenLastCalledWith(true);
    expect(s.actions()[0].price).toBe(100);

    const target = s.core.lineTargetsRef.current.get("exit")!;
    s.core.lineTargetsRef.current.set("exit", { ...target });
    s.line.applyOptions({ price: 110 });
    s.events.get("pointermove")!(s.event(139));
    expect(s.actions()[0].price).toBe(95);
    const drop = s.events.get("pointerup")!(s.event(144));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
    ready.resolve(confirmedOrder(110, 8));
    await drop;
    expect(s.core.onOrderPriceChangeRef.current).toHaveBeenCalledWith("exit", { price: 90 }, 8);
    expect(s.core.setProtectiveEditing).toHaveBeenLastCalledWith(false);
  });

  it("does not submit the last preview when the synchronized order price differs from the initial price", async () => {
    const s = setup(async () => confirmedOrder(115, 8));
    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(134));
    await s.events.get("pointerup")!(s.event(139));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
    expect(s.options().price).toBe(110);
  });

  it("does not submit if the target disappears before pointer release", async () => {
    const s = setup();
    s.events.get("pointerdown")!(s.event(124));
    s.events.get("pointermove")!(s.event(134));
    s.core.lineTargetsRef.current.delete("exit");
    await s.events.get("pointerup")!(s.event(139));
    expect(s.core.onOrderPriceChangeRef.current).not.toHaveBeenCalled();
  });
});
