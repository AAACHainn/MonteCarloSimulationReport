import { describe, expect, it, vi } from "vitest";
import type { IPrimitivePaneRenderer, SeriesAttachedParameter, Time } from "lightweight-charts";
import { AnchoredVwapPrimitive } from "./anchored-vwap-primitive";
import { DEFAULT_AVWAP_STYLE, type AnchoredVwapDrawing } from "./chart-drawings";

const start = "2026-10-01T00:01:00Z";
const second = "2026-10-01T00:02:00Z";
const drawing: AnchoredVwapDrawing = {
  id: "vwap", datasetId: "market", type: "ANCHORED_VWAP", createdAt: start, updatedAt: start,
  geometry: { anchor: { timestamp: start, sourceSequence: 1, price: 99 } }, style: DEFAULT_AVWAP_STYLE,
};
const points = [
  { timestamp: start, value: 101, startsCurve: true },
  { timestamp: second, value: 104, startsCurve: false },
];

function setup() {
  const primitive = new AnchoredVwapPrimitive();
  const timeToCoordinate = vi.fn((time: number): number => time === Date.parse(start) / 1000 ? 50 : 75);
  primitive.attached({ chart: { timeScale: () => ({ timeToCoordinate }) },
    series: { priceToCoordinate: (price: number) => 200 - price }, requestUpdate: vi.fn(),
  } as unknown as SeriesAttachedParameter<Time>);
  const context = { save: vi.fn(), restore: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), beginPath: vi.fn(),
    stroke: vi.fn(), setLineDash: vi.fn(), arc: vi.fn() };
  const target = { useMediaCoordinateSpace: (draw: (scope: unknown) => void) =>
    draw({ context, mediaSize: { width: 200, height: 180 } }),
  } as unknown as Parameters<IPrimitivePaneRenderer["draw"]>[0];
  const render = () => {
    context.arc.mockClear();
    primitive.paneViews()[0].renderer()?.draw(target);
  };
  return { primitive, timeToCoordinate, render, arc: context.arc };
}

describe("anchored VWAP start handle", () => {
  it("draws the handle on the calculated start only when hovered or selected", () => {
    const { primitive, render, arc } = setup();
    primitive.setCurves([{ drawing, points }], null, 2);
    render();
    expect(arc).not.toHaveBeenCalled();
    expect(primitive.hitTestAt({ x: 50, y: 99 })?.part).toBe("start");
    primitive.setHovered(drawing.id);
    render();
    expect(arc).toHaveBeenCalledWith(50, 99, 3, 0, Math.PI * 2);
    primitive.setHovered(null);
    render();
    expect(arc).not.toHaveBeenCalled();
    primitive.setCurves([{ drawing, points }], drawing.id, 2);
    render();
    expect(arc).toHaveBeenCalledWith(50, 99, 5, 0, Math.PI * 2);
  });

  it("does not use a clipped or off-screen curve segment as an anchor", () => {
    const { primitive, render, arc, timeToCoordinate } = setup();
    primitive.setCurves([{ drawing, points: points.slice(1) }], drawing.id, 2);
    render();
    expect(arc).not.toHaveBeenCalled();
    expect(primitive.hitTestAt({ x: 75, y: 96 })?.part).toBe("line");
    timeToCoordinate.mockImplementation(time => time === Date.parse(start) / 1000 ? -1 : 75);
    primitive.setCurves([{ drawing, points }], drawing.id, 2);
    render();
    expect(arc).not.toHaveBeenCalled();
    expect(primitive.hasVisibleStart()).toBe(false);
  });

  it("only accepts hits in the price pane when a line crosses the price axis", () => {
    const { primitive, render, timeToCoordinate } = setup();
    timeToCoordinate.mockImplementation(time => time === Date.parse(start) / 1000 ? 190 : 210);
    primitive.setCurves([{ drawing, points }], null, 2);
    render();
    expect(primitive.hitTestAt({ x: 199, y: 98 })?.part).toBe("line");
    expect(primitive.hitTestAt({ x: 205, y: 97 })).toBeNull();
    timeToCoordinate.mockImplementation(time => time === Date.parse(start) / 1000 ? 196 : 210);
    render();
    expect(primitive.hitTestAt({ x: 201, y: 99 })).toBeNull();
  });
});
