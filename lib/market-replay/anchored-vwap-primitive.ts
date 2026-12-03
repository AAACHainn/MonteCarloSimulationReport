import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time, UTCTimestamp } from "lightweight-charts";
import { trendLineCanvasDashArray, type AnchoredVwapDrawing } from "./chart-drawings";
import type { AggregatedMarketBarData } from "./types";

type Point = { x: number; y: number };
type Curve = { drawing: AnchoredVwapDrawing; points: { timestamp: string; value: number | null; startsCurve: boolean }[] };
const distance = (point: Point, from: Point, to: Point) => {
  const x = to.x - from.x, y = to.y - from.y;
  const fraction = Math.max(0, Math.min(1, ((point.x - from.x) * x + (point.y - from.y) * y) / (x * x + y * y || 1)));
  return Math.hypot(point.x - from.x - x * fraction, point.y - from.y - y * fraction);
};

export class AnchoredVwapPrimitive implements ISeriesPrimitive<Time> {
  private host: SeriesAttachedParameter<Time> | null = null;
  private curves: Curve[] = [];
  private revealed = -1;
  private selected: string | null = null;
  private hovered: string | null = null;
  private cursor: AggregatedMarketBarData | null = null;
  private preview: { id: string; bar: AggregatedMarketBarData } | null = null;
  private hits: { id: string; anchor: Point | null; points: (Point | null)[] }[] = [];
  private paneSize = { width: 0, height: 0 };
  private readonly view: IPrimitivePaneView = { zOrder: () => "top", renderer: () => ({ draw: target => this.draw(target) }) };

  attached(host: SeriesAttachedParameter<Time>) { this.host = host; }
  detached() { this.host = null; this.hits = []; this.hovered = null; }
  paneViews() { return [this.view]; }

  setCurves(curves: Curve[], selected: string | null, revealed: number) {
    this.revealed = revealed;
    if (!curves.length && !this.curves.length && !this.cursor && !this.preview) return;
    this.curves = curves;
    this.selected = selected;
    if (this.hovered && !curves.some(curve => curve.drawing.id === this.hovered)) this.hovered = null;
    this.hits = [];
    this.host?.requestUpdate();
  }

  setCursor(bar: AggregatedMarketBarData | null) {
    this.cursor = bar;
    this.host?.requestUpdate();
  }

  setPreview(preview: { id: string; bar: AggregatedMarketBarData } | null) {
    this.preview = preview;
    this.host?.requestUpdate();
  }

  setHovered(id: string | null) {
    if (this.hovered === id) return;
    this.hovered = id;
    this.host?.requestUpdate();
  }

  hasVisibleStart(id?: string) {
    return this.hits.some(hit => hit.anchor !== null && (id === undefined || hit.id === id));
  }

  anchorPoint(id: string) { return this.hits.find(hit => hit.id === id)?.anchor ?? null; }

  hitTestAt(point: Point) {
    if (point.x < 0 || point.x >= this.paneSize.width || point.y < 0 || point.y >= this.paneSize.height) return null;
    for (const hit of [...this.hits].reverse()) {
      if (!hit.anchor) continue;
      const d = Math.hypot(point.x - hit.anchor.x, point.y - hit.anchor.y);
      if (d <= 8) return { drawingId: hit.id, part: "start" as const, distance: d, priority: 3 };
    }
    for (const hit of [...this.hits].reverse()) {
      for (let index = 0; index < hit.points.length; index++) {
        const to = hit.points[index], from = hit.points[index - 1] ?? to;
        if (!from || !to) continue;
        const d = distance(point, from, to);
        if (d <= 5) return { drawingId: hit.id, part: "line" as const, distance: d, priority: 1 };
      }
    }
    return null;
  }

  private coordinate(timestamp: string, value: number): Point | null {
    if (!this.host) return null;
    const x = this.host.chart.timeScale().timeToCoordinate(Math.floor(Date.parse(timestamp) / 1000) as UTCTimestamp);
    const y = this.host.series.priceToCoordinate(value);
    return x === null || y === null ? null : { x, y };
  }

  private draw(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]) {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      this.paneSize = mediaSize;
      this.hits = [];
      context.save();
      const marker = (point: Point, color: string, size: number) => {
        context.globalAlpha = 1;
        context.setLineDash([]);
        context.lineWidth = 2;
        context.strokeStyle = color;
        context.beginPath();
        context.arc(point.x, point.y, size, 0, Math.PI * 2);
        context.stroke();
      };
      for (const { drawing, points } of this.curves) {
        const { style, id } = drawing;
        const coordinates = points.map(point => point.value === null ? null : this.coordinate(point.timestamp, point.value));
        context.globalAlpha = style.opacity / 100;
        context.strokeStyle = style.color;
        context.lineWidth = style.width;
        context.setLineDash(trendLineCanvasDashArray(style.lineStyle));
        context.beginPath();
        let previous: Point | null = null;
        for (const point of coordinates) {
          if (point) {
            if (previous) context.lineTo(point.x, point.y);
            else { context.moveTo(point.x, point.y); context.lineTo(point.x + 0.1, point.y); }
          }
          previous = point;
        }
        context.stroke();
        const startIndex = points.findIndex(point => point.startsCurve);
        const origin = coordinates[startIndex];
        const handle = origin && origin.x >= 0 && origin.x < mediaSize.width && origin.y >= 0 && origin.y < mediaSize.height
          ? origin : null;
        const moving = this.preview?.id === id && this.preview.bar.firstSequence <= this.revealed ? this.preview.bar : null;
        const startValue = points[startIndex]?.value;
        const markerPoint = moving && startValue != null ? this.coordinate(moving.timestamp, startValue) : handle;
        if (markerPoint && (this.selected === id || this.hovered === id || moving)) {
          marker(markerPoint, style.color, this.selected === id ? 5 : 3);
        }
        this.hits.push({ id, anchor: style.opacity || this.selected === id ? handle : null, points: style.opacity ? coordinates : [] });
      }
      if (this.cursor && this.cursor.firstSequence <= this.revealed) {
        const point = this.coordinate(this.cursor.timestamp, this.cursor.close);
        if (point) marker(point, "#2962FF", 5);
      }
      context.restore();
    });
  }
}
