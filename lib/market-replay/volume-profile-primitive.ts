import { chartThemes, type ChartTheme } from "@/lib/chart-theme";
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time, UTCTimestamp } from "lightweight-charts";
import type { AggregatedMarketBarData } from "./types";
import type { VolumeProfileResponse } from "./volume-profile";
import type { VolumeProfileStyle } from "./volume-profile-style";

type Marker = { id: string; start: number; end: number; selected: boolean };
type Graphic = { response: VolumeProfileResponse; style: VolumeProfileStyle; low: number; high: number };
type Point = { x: number; y: number };
type HandlePoint = Point & { candleX: number };
const handleY = (height: number) => height - 19;

function firstIndex(bars: AggregatedMarketBarData[], sequence: number) {
  let low = 0, high = bars.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (bars[middle].lastSequence < sequence) low = middle + 1;
    else high = middle;
  }
  return low;
}

export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  private attachedTo: SeriesAttachedParameter<Time> | null = null;
  private bars: AggregatedMarketBarData[] = [];
  private profiles: Graphic[] = [];
  private markers: Marker[] = [];
  private revealed = -1;
  private cursor: { sequence: number; start: number | null } | null = null;
  private theme = chartThemes.light;
  private handles: Array<{ marker: Marker; start: HandlePoint | null; end: HandlePoint | null }> = [];
  private readonly profileView: IPrimitivePaneView = { zOrder: () => "bottom", renderer: () => ({ draw: (target) => this.renderProfiles(target) }) };
  private readonly markerView: IPrimitivePaneView = { zOrder: () => "top", renderer: () => ({ draw: (target) => this.renderMarkers(target) }) };

  attached(param: SeriesAttachedParameter<Time>) { this.attachedTo = param; }
  detached() { this.attachedTo = null; this.handles = []; }
  paneViews() { return [this.profileView, this.markerView]; }

  setProfiles(bars: AggregatedMarketBarData[], profiles: Graphic[], theme: ChartTheme, revealed: number) {
    this.bars = bars;
    this.profiles = profiles;
    this.theme = theme;
    this.revealed = revealed;
    this.attachedTo?.requestUpdate();
  }

  setMarkers(markers: Marker[]) {
    this.markers = markers;
    this.attachedTo?.requestUpdate();
  }

  setCursor(cursor: { sequence: number; start: number | null } | null) {
    this.cursor = cursor;
    this.attachedTo?.requestUpdate();
  }

  hitTestAt(point: Point) {
    for (const handle of [...this.handles].reverse()) {
      for (const part of ["start", "end"] as const) {
        if (handle.marker[part] > this.revealed) continue;
        const anchor = handle[part];
        if (!anchor) continue;
        const distance = Math.hypot(anchor.x - point.x, anchor.y - point.y);
        if (distance <= 8) return { drawingId: handle.marker.id, part, distance, priority: 3 };
      }
    }
    return null;
  }

  getDrawingCoordinates(id: string) {
    const handles = this.handles.find((item) => item.marker.id === id);
    if (!handles) return null;
    const start = handles.start ?? handles.end, end = handles.end ?? handles.start;
    return start && end ? { start: { x: start.candleX, y: start.y }, end: { x: end.candleX, y: end.y } } : null;
  }

  private xAt(index: number) {
    const bar = this.bars[index];
    if (!bar) return null;
    return this.attachedTo?.chart.timeScale().timeToCoordinate(Math.floor(Date.parse(bar.timestamp) / 1000) as UTCTimestamp) ?? null;
  }

  private renderProfiles(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]) {
    const attached = this.attachedTo;
    if (!attached || !this.bars.length) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const { width, height } = mediaSize;
      const spacing = attached.chart.timeScale().options().barSpacing;
      context.save();
      for (const { response, style, low: lowRow, high: highRow } of this.profiles) {
        if (!response.actual || response.poc === null) continue;
        const { firstSequence, lastSequence } = response.actual;
        if (lastSequence < this.bars[0].firstSequence || firstSequence > this.bars.at(-1)!.lastSequence) continue;
        const first = firstIndex(this.bars, firstSequence);
        const last = firstIndex(this.bars, lastSequence);
        const left = this.xAt(first), right = this.xAt(Math.min(last, this.bars.length - 1));
        if (left === null || right === null || left > width || right + spacing < 0) continue;
        const origin = left - spacing / 2;
        const end = right + spacing / 2;
        const maxWidth = (end - origin) * style.widthPercent / 100;
        const maxVolume = Math.max(...response.rows.map((row) => row.volume));
        context.fillStyle = style.barColor ?? this.theme.selection;
        for (const [index, row] of response.rows.entries()) {
          if (row.volume === 0) continue;
          const high = attached.series.priceToCoordinate(row.high);
          const low = attached.series.priceToCoordinate(row.low);
          if (high === null || low === null || low < 0 || high > height) continue;
          context.globalAlpha = style.barOpacity / 100 * (index >= lowRow && index <= highRow ? 1 : 0.5);
          context.fillRect(origin, high - 1, (row.volume / maxVolume) * maxWidth, Math.max(2, low - high + 2));
        }
        const prices = { poc: response.poc, vah: response.rows[highRow].high, val: response.rows[lowRow].low };
        for (const name of ["val", "vah", "poc"] as const) {
          const line = style[name];
          if (!line.visible) continue;
          const price = prices[name];
          const y = attached.series.priceToCoordinate(price);
          if (y === null || y < 0 || y > height) continue;
          context.globalAlpha = line.opacity / 100;
          context.strokeStyle = line.color ?? (name === "poc" ? this.theme.selection : this.theme.text);
          context.lineWidth = line.width;
          context.setLineDash(line.pattern === "DASHED" ? [3, 3] : line.pattern === "DOTTED" ? [1, 2] : []);
          context.beginPath();
          context.moveTo(origin, y);
          context.lineTo(end, y);
          context.stroke();
        }
      }
      context.restore();
    });
  }

  private renderMarkers(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]) {
    target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
      this.handles = [];
      const point = (sequence: number, offset = 0): HandlePoint | null => {
        if (sequence > this.revealed) return null;
        const index = firstIndex(this.bars, sequence);
        if (!this.bars[index] || this.bars[index].firstSequence > sequence) return null;
        const x = this.xAt(index);
        return x === null || x + offset < 0 || x + offset > width ? null : { x: x + offset, y: handleY(height), candleX: x };
      };
      const draw = (position: Point, radius: number) => {
        context.beginPath();
        context.arc(position.x, position.y, radius, 0, Math.PI * 2);
        context.fill();
      };
      context.save();
      context.fillStyle = this.theme.selection;
      for (const marker of this.markers) {
        const sameColumn = firstIndex(this.bars, marker.start) === firstIndex(this.bars, marker.end);
        const start = point(marker.start, sameColumn ? -5 : 0);
        const end = point(marker.end, sameColumn ? 5 : 0);
        context.globalAlpha = marker.selected ? 1 : 0.7;
        // The clipped range never creates a draggable handle for an unrevealed endpoint.
        if (start) draw(start, marker.selected ? 4 : 3);
        if (end) draw(end, marker.selected ? 4 : 3);
        this.handles.push({ marker, start, end });
      }
      if (this.cursor) {
        context.globalAlpha = 1;
        for (const sequence of [this.cursor.start, this.cursor.sequence]) {
          const position = sequence === null ? null : point(sequence);
          if (!position) continue;
          context.strokeStyle = this.theme.selection;
          context.setLineDash([4, 4]);
          context.beginPath();
          context.moveTo(position.x, 0);
          context.lineTo(position.x, height);
          context.stroke();
          draw(position, 4);
        }
      }
      context.restore();
    });
  }
}
