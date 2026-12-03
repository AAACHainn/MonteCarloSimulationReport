import { z } from "zod";
import { DEFAULT_VOLUME_PROFILE_STYLE, volumeProfileStyleSchema, type VolumeProfileStyle } from "./volume-profile-style";
import { drawingTimelineLocator, type DrawingTimelineLocator } from "./drawing-timeline";
import {
  AggregationCalendar,
} from "@/lib/market-replay/aggregation";
import type { AggregatedMarketBarData, TradingSessionConfig } from "@/lib/market-replay/types";

export const DRAWING_TYPE_TREND_LINE = "TREND_LINE" as const;
export const DRAWING_TYPE_FIB_RETRACEMENT = "FIB_RETRACEMENT" as const;
export const DRAWING_TYPE_RECTANGLE = "RECTANGLE" as const;
export const DRAWING_TYPE_TEXT = "TEXT" as const;
export const DRAWING_TYPE_ARROW_UP = "ARROW_UP" as const;
export const DRAWING_TYPE_ARROW_DOWN = "ARROW_DOWN" as const;
export const DRAWING_TYPE_ABCD = "AB_CD" as const;
export const DRAWING_TYPE_AVWAP = "ANCHORED_VWAP" as const;
export const DRAWING_TYPE_VOLUME_PROFILE = "FIXED_VOLUME_PROFILE" as const;
export const TREND_LINE_STYLES = ["SOLID", "DASHED", "DOTTED"] as const;
export const DRAWING_TYPES = [DRAWING_TYPE_TREND_LINE, DRAWING_TYPE_FIB_RETRACEMENT, DRAWING_TYPE_RECTANGLE, DRAWING_TYPE_TEXT, DRAWING_TYPE_ARROW_UP, DRAWING_TYPE_ARROW_DOWN, DRAWING_TYPE_ABCD, DRAWING_TYPE_VOLUME_PROFILE, DRAWING_TYPE_AVWAP] as const;

export type DrawingType = (typeof DRAWING_TYPES)[number];
export type DrawingTool = DrawingType;
export type ArrowDrawingType = typeof DRAWING_TYPE_ARROW_UP | typeof DRAWING_TYPE_ARROW_DOWN;
export type TwoPointDrawingTool = Exclude<DrawingTool, "TEXT" | ArrowDrawingType | typeof DRAWING_TYPE_ABCD | typeof DRAWING_TYPE_AVWAP>;
export function isArrowDrawingType(type: string): type is ArrowDrawingType {
  return type === DRAWING_TYPE_ARROW_UP || type === DRAWING_TYPE_ARROW_DOWN;
}
export function isArrowDrawing(drawing: MarketDrawing): drawing is ArrowDrawing {
  return isArrowDrawingType(drawing.type);
}

export type DrawingAnchor = {
  timestamp: string;
  sourceSequence: number | null;
  price: number;
};

export type ArrowGeometry = { anchor: DrawingAnchor };
export type ArrowStyle = { color: string };
export type ArrowDrawing = Omit<TrendLineDrawing, "type" | "geometry" | "style"> & {
  type: ArrowDrawingType; geometry: ArrowGeometry; style: ArrowStyle;
};
export type ArrowTemplate = { id: string; name: string; style: ArrowStyle };
export type ArrowPreferences = { defaultStyle: ArrowStyle; templates: ArrowTemplate[] };
export const DEFAULT_ARROW_STYLES: Record<ArrowDrawingType, ArrowStyle> = {
  ARROW_UP: { color: "#059669" }, ARROW_DOWN: { color: "#dc2626" },
};

export type TrendLineGeometry = {
  start: DrawingAnchor;
  end: DrawingAnchor;
};

export type AbcdGeometry = { a: DrawingAnchor; b: DrawingAnchor; c: DrawingAnchor };
export type AbcdDrawing = Omit<FibonacciRetracementDrawing, "type" | "geometry"> & { type: typeof DRAWING_TYPE_ABCD; geometry: AbcdGeometry };
export function abcdPriceAtLevel(geometry: AbcdGeometry, level = 1) {
  return geometry.c.price + (geometry.b.price - geometry.a.price) * level;
}
export function isValidAbcdGeometry(geometry: AbcdGeometry) {
  return geometry.a.price !== geometry.b.price && Date.parse(geometry.b.timestamp) !== Date.parse(geometry.c.timestamp)
    && Number.isFinite(abcdPriceAtLevel(geometry, -10)) && Number.isFinite(abcdPriceAtLevel(geometry, 10));
}

export type TrendLineStyle = {
  color: string;
  opacity: number;
  width: number;
  lineStyle: (typeof TREND_LINE_STYLES)[number];
  showStartPrice: boolean;
  showEndPrice: boolean;
};

export type TrendLineDrawing = {
  id: string;
  datasetId: string;
  pane?: number;
  type: typeof DRAWING_TYPE_TREND_LINE;
  geometry: TrendLineGeometry;
  style: TrendLineStyle;
  createdAt: string;
  updatedAt: string;
};

export type FibonacciLevel = {
  value: number;
  enabled: boolean;
  color: string;
};

export type FibonacciRetracementStyle = {
  width: number;
  lineStyle: (typeof TREND_LINE_STYLES)[number];
  levels: FibonacciLevel[];
  singleColor: string | null;
  showPrices: boolean;
  showLevels: boolean;
};

export type FibonacciRetracementDrawing = {
  id: string;
  datasetId: string;
  pane?: number;
  type: typeof DRAWING_TYPE_FIB_RETRACEMENT;
  geometry: TrendLineGeometry;
  style: FibonacciRetracementStyle;
  createdAt: string;
  updatedAt: string;
};

export type RectangleStyle = {
  fillColor: string;
  fillOpacity: number;
  borderStyle: "NONE" | (typeof TREND_LINE_STYLES)[number];
  borderColor: string;
  borderWidth: number;
};
export type RectangleDrawing = Omit<TrendLineDrawing, "type" | "style"> & {
  type: typeof DRAWING_TYPE_RECTANGLE;
  style: RectangleStyle;
};
export type RectangleTemplate = { id: string; name: string; style: RectangleStyle };
export type RectanglePreferences = { defaultStyle: RectangleStyle; templates: RectangleTemplate[] };
export const DEFAULT_RECTANGLE_STYLE: RectangleStyle = {
  fillColor: "#2962FF", fillOpacity: 15, borderStyle: "NONE", borderColor: "#2962FF", borderWidth: 1,
};

export const TEXT_FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 36, 48] as const;
export const TEXT_MAX_LENGTH = 2000;
export const TEXT_MAX_LINES = 50;
export type TextGeometry = { anchor: DrawingAnchor; text: string };
export type TextDrawingStyle = {
  color: string; fontSize: (typeof TEXT_FONT_SIZES)[number]; bold: boolean; italic: boolean;
  backgroundEnabled: boolean; backgroundColor: string; backgroundOpacity: number;
  borderEnabled: boolean; borderColor: string; wrapEnabled: boolean; wrapWidth: number;
};
export type TextDrawing = Omit<TrendLineDrawing, "type" | "geometry" | "style"> & {
  type: "TEXT"; geometry: TextGeometry; style: TextDrawingStyle;
};
export type TextTemplate = { id: string; name: string; style: TextDrawingStyle };
export type TextPreferences = { defaultStyle: TextDrawingStyle; templates: TextTemplate[] };
export const DEFAULT_TEXT_STYLE: TextDrawingStyle = {
  color: "#2962FF", fontSize: 18, bold: false, italic: false,
  backgroundEnabled: false, backgroundColor: "#FFFFFF", backgroundOpacity: 90,
  borderEnabled: false, borderColor: "#2962FF", wrapEnabled: true, wrapWidth: 240,
};
export function normalizeDrawingText(text: string) { return text.replace(/\r\n?/g, "\n"); }
export type FixedVolumeProfileDrawing = Omit<TrendLineDrawing, "type" | "style"> & { type: typeof DRAWING_TYPE_VOLUME_PROFILE; style: VolumeProfileStyle };
export type TwoPointDrawing = TrendLineDrawing | FibonacciRetracementDrawing | RectangleDrawing | FixedVolumeProfileDrawing;
export type AnchoredVwapDrawing = Omit<TrendLineDrawing, "type" | "geometry" | "style"> & {
  type: typeof DRAWING_TYPE_AVWAP; geometry: ArrowGeometry; style: AnchoredVwapStyle;
};
export type MarketDrawing = TwoPointDrawing | TextDrawing | ArrowDrawing | AbcdDrawing | AnchoredVwapDrawing;
export type DrawingGeometry = TrendLineGeometry | TextGeometry | ArrowGeometry | AbcdGeometry;
export type MarketDrawingStyle = TrendLineStyle | FibonacciRetracementStyle | RectangleStyle | TextDrawingStyle | ArrowStyle | VolumeProfileStyle | AnchoredVwapStyle;
type NewDrawing<T> = T extends MarketDrawing ? Omit<T, "id" | "createdAt" | "updatedAt"> : never;
export type NewMarketDrawing = NewDrawing<MarketDrawing>;
export function twoPointDrawingInput(datasetId: string, type: TwoPointDrawingTool, geometry: TrendLineGeometry,
  styles: { rectangle: RectangleStyle; trend: TrendLineStyle; fibonacci: FibonacciRetracementStyle }): NewMarketDrawing {
  const base = { datasetId, geometry };
  switch (type) {
    case "RECTANGLE": return { ...base, type, style: { ...styles.rectangle } };
    case "FIXED_VOLUME_PROFILE": return { ...base, type, style: DEFAULT_VOLUME_PROFILE_STYLE };
    case "TREND_LINE": return { ...base, type, style: { ...styles.trend } };
    case "FIB_RETRACEMENT": return { ...base, type, style: { ...styles.fibonacci, levels: styles.fibonacci.levels.map(level => ({ ...level })) } };
  }
}

export type TrendLineTemplate = {
  id: string;
  name: string;
  style: TrendLineStyle;
};

export type TrendLinePreferences = {
  defaultStyle: TrendLineStyle;
  templates: TrendLineTemplate[];
};

export type FibonacciRetracementTemplate = {
  id: string;
  name: string;
  style: FibonacciRetracementStyle;
};

export type FibonacciRetracementPreferences = {
  defaultStyle: FibonacciRetracementStyle;
  templates: FibonacciRetracementTemplate[];
};

export const DEFAULT_TREND_LINE_STYLE: TrendLineStyle = {
  color: "#2962FF",
  opacity: 100,
  width: 2,
  lineStyle: "SOLID",
  showStartPrice: false,
  showEndPrice: false,
};

export const DEFAULT_FIBONACCI_RETRACEMENT_STYLE: FibonacciRetracementStyle = {
  width: 1,
  lineStyle: "SOLID",
  singleColor: null,
  showPrices: true,
  showLevels: true,
  levels: [
    { value: 0, enabled: true, color: "#787B86" },
    { value: 0.236, enabled: true, color: "#F23645" },
    { value: 0.382, enabled: true, color: "#FF9800" },
    { value: 0.5, enabled: true, color: "#4CAF50" },
    { value: 0.618, enabled: true, color: "#089981" },
    { value: 0.786, enabled: true, color: "#2962FF" },
    { value: 1, enabled: true, color: "#787B86" },
    { value: 1.272, enabled: false, color: "#7B1FA2" },
    { value: 1.618, enabled: false, color: "#9C27B0" },
    { value: 2.618, enabled: false, color: "#E91E63" },
  ],
};

export const DEFAULT_ABCD_STYLE: FibonacciRetracementStyle = {
  width: 1, lineStyle: "SOLID", singleColor: "#2962FF", showPrices: false, showLevels: false,
  levels: [{ value: 0, enabled: true, color: "#2962FF" }, { value: 1, enabled: true, color: "#2962FF" }],
};

const finiteNumber = z.number().finite();
const drawingAnchorSchema = z.object({
  timestamp: z.string().datetime({ offset: true }),
  sourceSequence: z.number().int().nonnegative().nullable(),
  price: finiteNumber,
}).strict();

export const abcdGeometrySchema = z.object({ a: drawingAnchorSchema, b: drawingAnchorSchema, c: drawingAnchorSchema })
  .strict().refine(isValidAbcdGeometry);

export const arrowGeometrySchema = z.object({ anchor: drawingAnchorSchema }).strict();
export const arrowStyleSchema = z.object({ color: z.string().regex(/^#[0-9a-f]{6}$/i) }).strict();
const arrowPreferencesSchema = z.object({ defaultStyle: arrowStyleSchema,
  templates: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(50), style: arrowStyleSchema }).strict()).max(50),
}).strict();
export function parseArrowPreferences(value: string | null, type: ArrowDrawingType): ArrowPreferences {
  try { const parsed = arrowPreferencesSchema.safeParse(value ? JSON.parse(value) : null); if (parsed.success) return parsed.data; }
  catch { /* Unavailable or invalid browser storage uses the direction's defaults. */ }
  return { defaultStyle: { ...DEFAULT_ARROW_STYLES[type] }, templates: [] };
}

export const textGeometrySchema = z.object({
  anchor: drawingAnchorSchema,
  text: z.string().transform(normalizeDrawingText).pipe(z.string().max(TEXT_MAX_LENGTH)
    .refine(text => text.length <= TEXT_MAX_LENGTH && text.trim().length > 0 && text.split("\n").length <= TEXT_MAX_LINES)),
}).strict();
export const textDrawingStyleSchema = z.object({
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  fontSize: z.number().refine((size): size is TextDrawingStyle["fontSize"] => TEXT_FONT_SIZES.includes(size as TextDrawingStyle["fontSize"])),
  bold: z.boolean(), italic: z.boolean(), backgroundEnabled: z.boolean(),
  backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i), backgroundOpacity: z.number().int().min(0).max(100),
  borderEnabled: z.boolean(), borderColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  wrapEnabled: z.boolean(), wrapWidth: z.number().int().min(120).max(800),
}).strict();
const textPreferencesSchema = z.object({ defaultStyle: textDrawingStyleSchema,
  templates: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(50), style: textDrawingStyleSchema }).strict()).max(50),
}).strict();
export function parseTextPreferences(value: string | null): TextPreferences {
  try { const parsed = textPreferencesSchema.safeParse(value ? JSON.parse(value) : null); if (parsed.success) return parsed.data; }
  catch { /* Invalid or unavailable storage uses defaults. */ }
  return { defaultStyle: { ...DEFAULT_TEXT_STYLE }, templates: [] };
}

export const trendLineGeometrySchema = z.object({
  start: drawingAnchorSchema,
  end: drawingAnchorSchema,
}).strict();
export function validFixedVolumeProfileGeometry(geometry: TrendLineGeometry) {
  return geometry.start.sourceSequence !== null && geometry.end.sourceSequence !== null
    && geometry.start.sourceSequence <= geometry.end.sourceSequence;
}

export function fixedVolumeProfileGeometry(a: AggregatedMarketBarData, b: AggregatedMarketBarData): TrendLineGeometry {
  const [left, right] = a.firstSequence <= b.firstSequence ? [a, b] : [b, a];
  return {
    start: { timestamp: left.timestamp, sourceSequence: left.firstSequence, price: 0 },
    end: { timestamp: new Date(Date.parse(right.bucketEnd) - 1).toISOString(), sourceSequence: right.lastSequence, price: 0 },
  };
}
export function resizeFixedVolumeProfileGeometry(geometry: TrendLineGeometry, part: "start" | "end", bar: AggregatedMarketBarData): TrendLineGeometry {
  const replacement = fixedVolumeProfileGeometry(bar, bar);
  if (part === "start") return bar.firstSequence <= geometry.end.sourceSequence!
    ? { start: replacement.start, end: geometry.end } : { start: geometry.end, end: replacement.end };
  return bar.lastSequence >= geometry.start.sourceSequence!
    ? { start: geometry.start, end: replacement.end } : { start: replacement.start, end: geometry.start };
}

export const trendLineStyleSchema = z.object({
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  opacity: z.number().int().min(0).max(100),
  width: z.number().int().min(1).max(4),
  lineStyle: z.enum(TREND_LINE_STYLES),
  showStartPrice: z.boolean(),
  showEndPrice: z.boolean(),
}).strict();
export const anchoredVwapStyleSchema = trendLineStyleSchema.omit({ showStartPrice: true, showEndPrice: true });
// Older drawings and browser templates may still have the removed per-curve switch.
const storedAnchoredVwapStyleSchema = anchoredVwapStyleSchema.extend({ visible: z.boolean().optional() })
  .transform(({ color, opacity, width, lineStyle }) => ({ color, opacity, width, lineStyle }));
export type AnchoredVwapStyle = z.infer<typeof anchoredVwapStyleSchema>;
export const DEFAULT_AVWAP_STYLE: AnchoredVwapStyle = { color: DEFAULT_TREND_LINE_STYLE.color,
  opacity: DEFAULT_TREND_LINE_STYLE.opacity, width: DEFAULT_TREND_LINE_STYLE.width, lineStyle: DEFAULT_TREND_LINE_STYLE.lineStyle };
const anchoredVwapPreferencesSchema = z.object({
  defaultStyle: storedAnchoredVwapStyleSchema,
  templates: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(50),
    style: storedAnchoredVwapStyleSchema }).strict()).max(50),
}).strict();
export type AnchoredVwapPreferences = z.infer<typeof anchoredVwapPreferencesSchema>;
export type AnchoredVwapTemplate = AnchoredVwapPreferences["templates"][number];

export function parseAnchoredVwapPreferences(value: string | null): AnchoredVwapPreferences {
  try {
    const parsed = anchoredVwapPreferencesSchema.safeParse(value ? JSON.parse(value) : null);
    if (parsed.success) return parsed.data;
  } catch { /* Invalid or unavailable storage uses independent AVWAP defaults. */ }
  return { defaultStyle: DEFAULT_AVWAP_STYLE, templates: [] };
}

const anchoredVwapGeometrySchema = arrowGeometrySchema.refine(({ anchor }) => anchor.sourceSequence !== null);
export function anchoredVwapGeometry(bar: AggregatedMarketBarData): ArrowGeometry {
  return { anchor: { sourceSequence: bar.firstSequence, timestamp: bar.timestamp, price: bar.close } };
}
const storedVolumeProfileStyleSchema = z.union([volumeProfileStyleSchema, trendLineStyleSchema.transform(() => DEFAULT_VOLUME_PROFILE_STYLE)]);

export const rectangleStyleSchema = z.object({
  fillColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  fillOpacity: z.number().int().min(0).max(100),
  borderStyle: z.enum(["NONE", ...TREND_LINE_STYLES]),
  borderColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  borderWidth: z.number().int().min(1).max(4),
}).strict().refine(style => style.fillOpacity > 0 || style.borderStyle !== "NONE", {
  message: "Rectangle must have a visible fill or border", path: ["fillOpacity"],
});

export function isValidRectangleGeometry(geometry: TrendLineGeometry) {
  return geometry.start.price !== geometry.end.price
    && Date.parse(geometry.start.timestamp) !== Date.parse(geometry.end.timestamp);
}

export const rectanglePreferencesSchema = z.object({
  defaultStyle: rectangleStyleSchema,
  templates: z.array(z.object({ id: z.string().min(1), name: z.string().trim().min(1).max(50),
    style: rectangleStyleSchema }).strict()).max(50),
}).strict();

export function parseRectanglePreferences(value: string | null): RectanglePreferences {
  try {
    const parsed = rectanglePreferencesSchema.safeParse(value ? JSON.parse(value) : null);
    if (parsed.success) return parsed.data;
  } catch { /* Invalid storage uses defaults. */ }
  return { defaultStyle: { ...DEFAULT_RECTANGLE_STYLE }, templates: [] };
}

export const fibonacciLevelSchema = z.object({
  value: finiteNumber.min(-10).max(10),
  enabled: z.boolean(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
}).strict();

export const fibonacciRetracementStyleSchema = z.object({
  width: z.number().int().min(1).max(4),
  lineStyle: z.enum(TREND_LINE_STYLES),
  levels: z.array(fibonacciLevelSchema).min(1).max(10),
  singleColor: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().default(null),
  showPrices: z.boolean().default(true),
  showLevels: z.boolean().default(true),
}).strict().refine(
  (style) => !hasDuplicateEnabledFibonacciLevels(style),
  { message: "Enabled Fibonacci levels must be unique", path: ["levels"] },
);

export function hasDuplicateEnabledFibonacciLevels(style: Pick<FibonacciRetracementStyle, "levels">) {
  const enabledValues = style.levels.filter((level) => level.enabled).map((level) => level.value);
  return new Set(enabledValues).size !== enabledValues.length;
}

export const trendLinePreferencesSchema = z.object({
  defaultStyle: trendLineStyleSchema,
  templates: z.array(z.object({
    id: z.string().min(1),
    name: z.string().trim().min(1).max(50),
    style: trendLineStyleSchema,
  }).strict()).max(50),
}).strict();

export const fibonacciRetracementPreferencesSchema = z.object({
  defaultStyle: fibonacciRetracementStyleSchema,
  templates: z.array(z.object({
    id: z.string().min(1),
    name: z.string().trim().min(1).max(50),
    style: fibonacciRetracementStyleSchema,
  }).strict()).max(50),
}).strict();

export const createMarketDrawingSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal(DRAWING_TYPE_AVWAP), clientId: z.string().uuid().optional(), geometry: anchoredVwapGeometrySchema,
    style: storedAnchoredVwapStyleSchema.default(DEFAULT_AVWAP_STYLE) }).strict(),
  z.object({ type: z.literal(DRAWING_TYPE_VOLUME_PROFILE), clientId: z.string().uuid().optional(),
    geometry: trendLineGeometrySchema.refine(validFixedVolumeProfileGeometry),
    style: storedVolumeProfileStyleSchema.default(DEFAULT_VOLUME_PROFILE_STYLE) }).strict(),
  z.object({ type: z.literal(DRAWING_TYPE_ABCD), clientId: z.string().uuid().optional(), geometry: abcdGeometrySchema,
    style: fibonacciRetracementStyleSchema.default(DEFAULT_ABCD_STYLE) }).strict(),
  z.object({ type: z.literal(DRAWING_TYPE_ARROW_UP), clientId: z.string().uuid().optional(), geometry: arrowGeometrySchema,
    style: arrowStyleSchema.default(DEFAULT_ARROW_STYLES.ARROW_UP) }).strict(),
  z.object({ type: z.literal(DRAWING_TYPE_ARROW_DOWN), clientId: z.string().uuid().optional(), geometry: arrowGeometrySchema,
    style: arrowStyleSchema.default(DEFAULT_ARROW_STYLES.ARROW_DOWN) }).strict(),
  z.object({ type: z.literal(DRAWING_TYPE_TEXT), clientId: z.string().uuid().optional(), geometry: textGeometrySchema,
    style: textDrawingStyleSchema.default(DEFAULT_TEXT_STYLE) }).strict(),
  z.object({
    type: z.literal(DRAWING_TYPE_RECTANGLE),
    clientId: z.string().uuid().optional(),
    geometry: trendLineGeometrySchema.refine(isValidRectangleGeometry),
    style: rectangleStyleSchema.default(DEFAULT_RECTANGLE_STYLE),
  }).strict(),
  z.object({
    type: z.literal(DRAWING_TYPE_TREND_LINE),
    clientId: z.string().uuid().optional(),
    geometry: trendLineGeometrySchema,
    style: trendLineStyleSchema.default(DEFAULT_TREND_LINE_STYLE),
  }).strict(),
  z.object({
    type: z.literal(DRAWING_TYPE_FIB_RETRACEMENT),
    clientId: z.string().uuid().optional(),
    geometry: trendLineGeometrySchema,
    style: fibonacciRetracementStyleSchema.default(DEFAULT_FIBONACCI_RETRACEMENT_STYLE),
  }).strict(),
]);

export const updateMarketDrawingSchema = z.object({
  geometry: z.union([trendLineGeometrySchema, textGeometrySchema, arrowGeometrySchema, abcdGeometrySchema]).optional(),
  style: z.union([storedAnchoredVwapStyleSchema, volumeProfileStyleSchema, trendLineStyleSchema, fibonacciRetracementStyleSchema, rectangleStyleSchema, textDrawingStyleSchema, arrowStyleSchema]).optional(),
}).strict().refine((value) => value.geometry !== undefined || value.style !== undefined);

type StoredDrawing = {
  id: string;
  datasetId: string;
  pane?: number;
  type: string;
  geometry: string;
  style: string;
  createdAt: Date;
  updatedAt: Date;
};

export function serializeMarketDrawing(record: StoredDrawing): MarketDrawing {
  const base = {
    id: record.id,
    datasetId: record.datasetId,
    ...(record.pane && record.pane !== 1 ? { pane: record.pane } : {}),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
  if (record.type === DRAWING_TYPE_AVWAP) return { ...base, type: DRAWING_TYPE_AVWAP,
    geometry: anchoredVwapGeometrySchema.parse(JSON.parse(record.geometry)), style: storedAnchoredVwapStyleSchema.parse(JSON.parse(record.style)) };
  if (record.type === DRAWING_TYPE_ABCD) return { ...base, type: DRAWING_TYPE_ABCD,
    geometry: abcdGeometrySchema.parse(JSON.parse(record.geometry)), style: fibonacciRetracementStyleSchema.parse(JSON.parse(record.style)) };
  if (isArrowDrawingType(record.type)) return { ...base, type: record.type,
    geometry: arrowGeometrySchema.parse(JSON.parse(record.geometry)), style: arrowStyleSchema.parse(JSON.parse(record.style)) };
  if (record.type === DRAWING_TYPE_TEXT) return { ...base, type: DRAWING_TYPE_TEXT,
    geometry: textGeometrySchema.parse(JSON.parse(record.geometry)), style: textDrawingStyleSchema.parse(JSON.parse(record.style)) };
  const geometry = trendLineGeometrySchema.parse(JSON.parse(record.geometry));
  if (record.type === DRAWING_TYPE_VOLUME_PROFILE) return { ...base, geometry, type: DRAWING_TYPE_VOLUME_PROFILE,
    style: storedVolumeProfileStyleSchema.parse(JSON.parse(record.style)) };
  if (record.type === DRAWING_TYPE_TREND_LINE) return {
    ...base,
    geometry,
    type: DRAWING_TYPE_TREND_LINE,
    style: trendLineStyleSchema.parse(JSON.parse(record.style)),
  };
  if (record.type === DRAWING_TYPE_FIB_RETRACEMENT) return {
    ...base,
    geometry,
    type: DRAWING_TYPE_FIB_RETRACEMENT,
    style: fibonacciRetracementStyleSchema.parse(JSON.parse(record.style)),
  };
  if (record.type === DRAWING_TYPE_RECTANGLE) return {
    ...base, geometry, type: DRAWING_TYPE_RECTANGLE, style: rectangleStyleSchema.parse(JSON.parse(record.style)),
  };
  throw new Error("Unsupported drawing type");
}

export function parseTrendLinePreferences(value: string | null): TrendLinePreferences {
  if (!value) return { defaultStyle: DEFAULT_TREND_LINE_STYLE, templates: [] };
  try {
    const parsed = trendLinePreferencesSchema.safeParse(JSON.parse(value));
    if (parsed.success) return parsed.data;
  } catch {
    // Invalid browser storage falls back to the default drawing style.
  }
  return { defaultStyle: DEFAULT_TREND_LINE_STYLE, templates: [] };
}

export function parseFibonacciRetracementPreferences(value: string | null): FibonacciRetracementPreferences {
  if (!value) return { defaultStyle: DEFAULT_FIBONACCI_RETRACEMENT_STYLE, templates: [] };
  try {
    const parsed = fibonacciRetracementPreferencesSchema.safeParse(JSON.parse(value));
    if (parsed.success) return parsed.data;
  } catch {
    // Invalid browser storage falls back to the default Fibonacci style.
  }
  return { defaultStyle: DEFAULT_FIBONACCI_RETRACEMENT_STYLE, templates: [] };
}

export function parseAbcdPreferences(value: string | null): FibonacciRetracementPreferences {
  try { const parsed = fibonacciRetracementPreferencesSchema.safeParse(value ? JSON.parse(value) : null); if (parsed.success) return parsed.data; }
  catch { /* Invalid or unavailable storage uses independent AB=CD defaults. */ }
  return { defaultStyle: { ...DEFAULT_ABCD_STYLE, levels: DEFAULT_ABCD_STYLE.levels.map(level => ({ ...level })) }, templates: [] };
}

export function drawingStyleMatchesType(type: DrawingType, style: MarketDrawingStyle) {
  if (isArrowDrawingType(type)) return arrowStyleSchema.safeParse(style).success;
  if (type === DRAWING_TYPE_TEXT) return textDrawingStyleSchema.safeParse(style).success;
  if (type === DRAWING_TYPE_RECTANGLE) return rectangleStyleSchema.safeParse(style).success;
  if (type === DRAWING_TYPE_AVWAP) return anchoredVwapStyleSchema.safeParse(style).success;
  if (type === DRAWING_TYPE_VOLUME_PROFILE) return volumeProfileStyleSchema.safeParse(style).success;
  return type === DRAWING_TYPE_TREND_LINE
    ? trendLineStyleSchema.safeParse(style).success
    : fibonacciRetracementStyleSchema.safeParse(style).success;
}

export function drawingGeometryMatchesType(type: string, geometry: DrawingGeometry) {
  if (!DRAWING_TYPES.includes(type as DrawingType)) return false;
  if (type === DRAWING_TYPE_AVWAP) return anchoredVwapGeometrySchema.safeParse(geometry).success;
  if (type === DRAWING_TYPE_ABCD) return abcdGeometrySchema.safeParse(geometry).success;
  if (isArrowDrawingType(type)) return arrowGeometrySchema.safeParse(geometry).success;
  if (type === DRAWING_TYPE_TEXT) return textGeometrySchema.safeParse(geometry).success;
  const result = trendLineGeometrySchema.safeParse(geometry);
  if (type === DRAWING_TYPE_VOLUME_PROFILE) return result.success && validFixedVolumeProfileGeometry(result.data);
  return result.success && (type !== DRAWING_TYPE_RECTANGLE || isValidRectangleGeometry(result.data));
}

export function fibonacciPriceAtLevel(geometry: TrendLineGeometry, level: number) {
  return geometry.start.price + (geometry.end.price - geometry.start.price) * level;
}

export function anchorForLogicalIndex({
  logicalIndex,
  price,
  bars,
  displayIntervalSeconds,
  sourceIntervalSeconds,
  session,
  timeline,
}: {
  logicalIndex: number;
  price: number;
  bars: AggregatedMarketBarData[];
  displayIntervalSeconds: number;
  sourceIntervalSeconds?: number;
  session?: TradingSessionConfig;
  timeline?: DrawingTimelineLocator;
}): DrawingAnchor {
  const index = Math.round(logicalIndex);
  const bar = bars[index];
  if (bar) return { timestamp: bar.timestamp, sourceSequence: bar.firstSequence, price };
  const referenceIndex = index < 0 ? 0 : bars.length - 1;
  const reference = bars[referenceIndex];
  const projectedTimestamp = timeline ? timeline.timestampForLogicalIndex(index) : reference && sourceIntervalSeconds && session
    ? aggregationBucketStartAtOffset({
      timestampMs: new Date(reference.timestamp).getTime(),
      bucketOffset: index - referenceIndex,
      displayIntervalSeconds,
      session,
    })
    : null;
  if ((timeline || (sourceIntervalSeconds && session)) && projectedTimestamp === null) {
    throw new RangeError("Drawing anchor is outside the supported trading calendar");
  }
  const timestamp = reference
    ? new Date(projectedTimestamp ?? (
      new Date(reference.timestamp).getTime() + (index - referenceIndex) * displayIntervalSeconds * 1_000
    )).toISOString()
    : new Date(0).toISOString();
  return { timestamp, sourceSequence: null, price };
}

export type ChartTimelineProjectionOptions = {
  sourceIntervalSeconds: number;
  session: TradingSessionConfig;
};

function aggregationBucketStartAtOffset({ timestampMs, bucketOffset, displayIntervalSeconds, session }: {
  timestampMs: number; bucketOffset: number; displayIntervalSeconds: number; session: TradingSessionConfig;
}) {
  return new AggregationCalendar(displayIntervalSeconds, session).timestampAtOffset(timestampMs, bucketOffset);
}

export type ChartTimelineAnchor = {
  timestamp: string;
  sourceSequence: number | null;
};

function barSequenceSpan(bars: AggregatedMarketBarData[], index: number) {
  const bar = bars[index];
  const next = bars[index + 1];
  const previous = bars[index - 1];
  if (next && next.firstSequence > bar.firstSequence) return next.firstSequence - bar.firstSequence;
  if (previous && bar.firstSequence > previous.firstSequence) return bar.firstSequence - previous.firstSequence;
  return Math.max(1, bar.expectedCount, bar.lastSequence - bar.firstSequence + 1);
}

/**
 * Captures a chart position in the source-data timeline instead of in the current
 * display interval's logical-index space. Fractional source sequences deliberately
 * represent positions between candle centres and are never persisted as drawings.
 */
export function timelineAnchorForLogicalIndex(
  logicalIndex: number,
  bars: AggregatedMarketBarData[],
  displayIntervalSeconds: number,
): ChartTimelineAnchor | null {
  if (!bars.length || !Number.isFinite(logicalIndex)) return null;
  const leftIndex = Math.floor(logicalIndex);
  const rightIndex = Math.ceil(logicalIndex);
  const left = bars[leftIndex];
  const right = bars[rightIndex];
  if (left && right) {
    const ratio = logicalIndex - leftIndex;
    const leftTime = new Date(left.timestamp).getTime();
    const rightTime = new Date(right.timestamp).getTime();
    return {
      timestamp: new Date(leftTime + (rightTime - leftTime) * ratio).toISOString(),
      sourceSequence: left.firstSequence + (right.firstSequence - left.firstSequence) * ratio,
    };
  }

  const referenceIndex = logicalIndex < 0 ? 0 : bars.length - 1;
  const reference = bars[referenceIndex];
  const offset = logicalIndex - referenceIndex;
  return {
    timestamp: new Date(
      new Date(reference.timestamp).getTime() + offset * Math.max(1, displayIntervalSeconds) * 1_000,
    ).toISOString(),
    sourceSequence: reference.firstSequence + offset * barSequenceSpan(bars, referenceIndex),
  };
}

export function logicalIndexForTimelineAnchor(
  anchor: ChartTimelineAnchor,
  bars: AggregatedMarketBarData[],
  displayIntervalSeconds: number,
  options?: ChartTimelineProjectionOptions,
) {
  if (!bars.length) return null;
  if (anchor.sourceSequence !== null && Number.isFinite(anchor.sourceSequence)) {
    const target = anchor.sourceSequence;
    if (target < bars[0].firstSequence) {
      return (target - bars[0].firstSequence) / barSequenceSpan(bars, 0);
    }
    for (let index = 0; index < bars.length; index += 1) {
      const bar = bars[index];
      const next = bars[index + 1];
      if (next && target >= next.firstSequence) continue;
      return index + (target - bar.firstSequence) / barSequenceSpan(bars, index);
    }
  }

  const target = new Date(anchor.timestamp).getTime();
  if (!Number.isFinite(target)) return null;
  if (options) {
    return drawingTimelineLocator(bars, displayIntervalSeconds, options).logicalIndexForTimestamp(target);
  }
  const firstTime = new Date(bars[0].timestamp).getTime();
  const lastTime = new Date(bars.at(-1)!.timestamp).getTime();
  const interval = Math.max(1, displayIntervalSeconds * 1_000);
  if (target < firstTime) return (target - firstTime) / interval;
  if (target > lastTime) return bars.length - 1 + (target - lastTime) / interval;
  for (let index = 1; index < bars.length; index += 1) {
    const right = new Date(bars[index].timestamp).getTime();
    if (right <= target) continue;
    const left = new Date(bars[index - 1].timestamp).getTime();
    const span = right - left;
    return index - 1 + (span > 0 ? (target - left) / span : 0);
  }
  return bars.length - 1;
}

export function logicalIndexForAnchor(
  anchor: DrawingAnchor,
  bars: AggregatedMarketBarData[],
  displayIntervalSeconds: number,
  options?: ChartTimelineProjectionOptions,
) {
  return drawingTimelineLocator(bars, displayIntervalSeconds, options).logicalIndexForAnchor(anchor);
}

export function snapScreenPointTo45(
  start: { x: number; y: number },
  end: { x: number; y: number },
) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return end;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: start.x + Math.cos(snapped) * distance,
    y: start.y + Math.sin(snapped) * distance,
  };
}

export function distanceToSegment(
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const ratio = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - (start.x + ratio * dx), point.y - (start.y + ratio * dy));
}

export function trendLineDashArray(style: TrendLineStyle["lineStyle"]) {
  if (style === "DASHED") return "8 6";
  if (style === "DOTTED") return "2 5";
  return undefined;
}

export function trendLineCanvasDashArray(style: TrendLineStyle["lineStyle"]) {
  if (style === "DASHED") return [8, 6];
  if (style === "DOTTED") return [2, 5];
  return [];
}
