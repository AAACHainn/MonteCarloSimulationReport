import { describe, expect, it, vi } from "vitest";
import { chartThemes } from "@/lib/chart-theme";
import type { SeriesAttachedParameter, Time } from "lightweight-charts";
import type { AggregatedMarketBarData } from "./types";
import { VolumeProfilePrimitive } from "./volume-profile-primitive";
import { DEFAULT_VOLUME_PROFILE_STYLE } from "./volume-profile-style";

describe("volume profile drawing settings", () => {
  it("uses the chosen box width, opacity and line styles, and skips hidden lines", () => {
    const primitive = new VolumeProfilePrimitive();
    primitive.attached({
      chart: { timeScale: () => ({ options: () => ({ barSpacing: 10 }), timeToCoordinate: (time: number) => time === 0 ? 20 : 100 }) },
      series: { priceToCoordinate: (price: number) => 100 - price }, requestUpdate: vi.fn(),
    } as unknown as SeriesAttachedParameter<Time>);
    const marks: Array<{ style: string; width: number; opacity: number }> = [];
    const fills: Array<{ color: string; opacity: number; width: number }> = [];
    const context = {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), setLineDash: vi.fn(),
      fillStyle: "", globalAlpha: 1, strokeStyle: "", lineWidth: 0,
      stroke() { marks.push({ style: this.strokeStyle, width: this.lineWidth, opacity: this.globalAlpha }); },
      fillRect(_x: number, _y: number, width: number) { fills.push({ color: this.fillStyle, opacity: this.globalAlpha, width }); },
    };
    const bars = [{ timestamp: new Date(0).toISOString(), firstSequence: 0, lastSequence: 0 },
      { timestamp: new Date(1000).toISOString(), firstSequence: 1, lastSequence: 1 }] as AggregatedMarketBarData[];
    primitive.setProfiles(bars, [{
      response: { actual: { firstSequence: 0, lastSequence: 1, firstTime: bars[0].timestamp, lastTime: bars[1].timestamp },
        rows: [{ low: 10, high: 10, volume: 10 }, { low: 11, high: 11, volume: 20 }], totalVolume: 30,
        poc: 11, valueAreaLow: 10, valueAreaHigh: 11, developing: false, outsideDisplaySession: false,
        sourceSeconds: 1, sourceCount: 2, missingCount: 0 },
      style: { ...DEFAULT_VOLUME_PROFILE_STYLE, barColor: "#123456", barOpacity: 60, widthPercent: 80,
        poc: { visible: true, color: "#345678", width: 3, pattern: "DOTTED", opacity: 65 },
        val: { ...DEFAULT_VOLUME_PROFILE_STYLE.val, visible: false },
        vah: { ...DEFAULT_VOLUME_PROFILE_STYLE.vah, visible: false } },
      low: 1, high: 1,
    }], chartThemes.light, 1);
    const renderer = primitive.paneViews()[0].renderer();
    const renderAt = (draw: (scope: { context: typeof context; mediaSize: { width: number; height: number } }) => void) =>
      draw({ context, mediaSize: { width: 200, height: 100 } });
    renderer!.draw({ useMediaCoordinateSpace: renderAt } as unknown as Parameters<NonNullable<typeof renderer>["draw"]>[0]);
    expect(fills).toEqual([{ color: "#123456", opacity: 0.3, width: 36 }, { color: "#123456", opacity: 0.6, width: 72 }]);
    expect(marks).toEqual([{ style: "#345678", width: 3, opacity: 0.65 }]);
    expect(context.setLineDash).toHaveBeenCalledWith([1, 2]);
  });
});
