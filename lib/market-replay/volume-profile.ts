import { z } from "zod";
import { addCalendarDays, tradingDayBounds, tradingDayForTimestamp } from "./chunks";
import { MAX_MARKET_BARS, type TradingSessionConfig } from "./types";
import { DEFAULT_VALUE_AREA_PERCENT, DEFAULT_VOLUME_PROFILE_ROWS, DEFAULT_VOLUME_PROFILE_STYLE, volumeProfileRowsSchema, volumeProfileStyleSchema, type VolumeProfileStyle } from "./volume-profile-style";

export const MAX_VOLUME_PROFILE_SOURCE_BARS = 500_000;
export const MAX_VOLUME_PROFILE_DAYS = 366;
export const VOLUME_PROFILE_SESSIONS = ["us", "asia", "europe"] as const;
export type VolumeProfileSessionName = (typeof VOLUME_PROFILE_SESSIONS)[number];
export const profileTimeZoneSchema = z.string().max(80).refine((value) => {
  if (!/^[a-zA-Z][a-zA-Z0-9_+/-]*$/.test(value)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
  catch { return false; }
});
const minute = z.number().int().min(0).max(1439);
const sessionHours = z.object({ timeZone: profileTimeZoneSchema, start: minute, end: minute }).strict();
export const profileSessionSchema = sessionHours.extend({
  enabled: z.boolean(),
  style: volumeProfileStyleSchema.optional(),
}).refine((value) => value.start !== value.end);

function withProfileStyle(session: z.infer<typeof profileSessionSchema>, fallback: VolumeProfileStyle = DEFAULT_VOLUME_PROFILE_STYLE) {
  return { ...session, style: session.style ?? structuredClone(fallback) };
}

const preferencesSchema = z.object({
  enabled: z.boolean(),
  us: profileSessionSchema,
  asia: profileSessionSchema,
  europe: profileSessionSchema,
  style: volumeProfileStyleSchema.optional(),
}).transform(({ enabled, us, asia, europe, style }) => ({
  enabled,
  us: withProfileStyle(us, style),
  asia: withProfileStyle(asia, style),
  europe: withProfileStyle(europe, style),
}));
export type VolumeProfilePreferences = z.infer<typeof preferencesSchema>;
export type ProfileSessionHours = z.infer<typeof sessionHours>;
export type ProfileTimeRange = { start: number; end: number };
export type ProfileRequest =
  | { kind: "fixed"; fromSequence: number; toSequence: number }
  | ({ kind: "session"; date: string } & ProfileSessionHours);
export type ProfilePriceRow = { low: number; high: number; volume: number };
export type VolumeProfileResult = {
  rows: ProfilePriceRow[];
  totalVolume: number;
  poc: number | null;
  valueAreaLow: number | null;
  valueAreaHigh: number | null;
};
export type VolumeProfileResponse = VolumeProfileResult & {
  sourceSeconds: number;
  sourceCount: number;
  missingCount: number;
  actual: { firstSequence: number; lastSequence: number; firstTime: string; lastTime: string } | null;
  developing: boolean;
  outsideDisplaySession: boolean;
};

export function defaultVolumeProfilePreferences(cmeEquity: boolean): VolumeProfilePreferences {
  return {
    enabled: false,
    us: withProfileStyle(cmeEquity
      ? { enabled: true, timeZone: "America/Chicago", start: 510, end: 915 }
      : { enabled: true, timeZone: "America/New_York", start: 570, end: 960 }),
    asia: withProfileStyle({ enabled: false, timeZone: "Asia/Tokyo", start: 540, end: 930 }),
    europe: withProfileStyle({ enabled: false, timeZone: "Europe/London", start: 480, end: 990 }),
  };
}

export function parseVolumeProfilePreferences(raw: string | null, cmeEquity: boolean) {
  try {
    const result = preferencesSchema.safeParse(raw === null ? null : JSON.parse(raw));
    if (result.success) return result.data;
  } catch { /* Invalid browser storage uses the preset. */ }
  return defaultVolumeProfilePreferences(cmeEquity);
}

const queryInteger = z.string().regex(/^-?\d+$/).transform(Number);
const sourceSequence = queryInteger.pipe(z.number().int().min(0).max(MAX_MARKET_BARS - 1));
const queryBase = z.object({ displaySession: z.enum(["ETH", "RTH"]),
  revealedSequence: queryInteger.pipe(z.number().int().min(-1).max(MAX_MARKET_BARS - 1)),
  rows: queryInteger.pipe(volumeProfileRowsSchema).default(String(DEFAULT_VOLUME_PROFILE_ROWS)) });
export const volumeProfileQuerySchema = z.discriminatedUnion("kind", [
  queryBase.extend({ kind: z.literal("fixed"), fromSequence: sourceSequence, toSequence: sourceSequence }),
  queryBase.extend({ kind: z.literal("session"), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    timeZone: profileTimeZoneSchema, start: queryInteger.pipe(minute), end: queryInteger.pipe(minute) }),
]);

const everyDay = [1, 2, 3, 4, 5, 6, 7];
function profileCalendar(hours: ProfileSessionHours): TradingSessionConfig {
  return { mode: hours.start > hours.end ? "OVERNIGHT_SESSION" : "DAILY_SESSION",
    timezone: hours.timeZone, openMinute: hours.start, closeMinute: hours.end, weekdays: everyDay };
}

export function profileSessionBounds(date: string, hours: ProfileSessionHours) {
  return tradingDayBounds(date, profileCalendar(hours));
}

function profileCalendarDates(range: ProfileTimeRange, calendar: TradingSessionConfig) {
  const first = tradingDayForTimestamp(range.start, calendar);
  const last = tradingDayForTimestamp(range.end - 1, calendar);
  // A repeated or skipped wall-clock time can disagree with the actual overnight interval.
  return calendar.mode === "OVERNIGHT_SESSION"
    ? { first: addCalendarDays(first, -1), last: addCalendarDays(last, 1) }
    : { first, last };
}

export function visibleProfileSessions(visible: ProfileTimeRange, hours: ProfileSessionHours) {
  if (visible.end <= visible.start) return [];
  const calendar = profileCalendar(hours);
  const { first, last } = profileCalendarDates(visible, calendar);
  const result: Array<{ date: string; range: ProfileTimeRange }> = [];
  for (let date = last; date >= first; date = addCalendarDays(date, -1)) {
    const range = tradingDayBounds(date, calendar);
    if (range.start < visible.end && range.end > visible.start && range.end > range.start) result.push({ date, range });
  }
  return result.reverse();
}

export function volumeProfileViewRanges(candles: readonly { timestamp: string; bucketEnd: string }[]) {
  const ranges: ProfileTimeRange[] = [];
  for (const candle of candles) {
    const start = Date.parse(candle.timestamp), end = Date.parse(candle.bucketEnd);
    const previous = ranges.at(-1);
    if (previous && start - previous.end < 86_400_000) previous.end = Math.max(end, previous.end);
    else ranges.push({ start, end });
  }
  return ranges;
}

export function profileDisplayRanges(range: ProfileTimeRange, calendar: TradingSessionConfig): ProfileTimeRange[] {
  if (range.end <= range.start) return [];
  if (calendar.mode === "TWENTY_FOUR_SEVEN") return [range];
  const { first, last } = profileCalendarDates(range, calendar);
  const ranges: ProfileTimeRange[] = [];
  for (let date = first; date <= last; date = addCalendarDays(date, 1)) {
    const weekday = new Date(date + "T00:00:00Z").getUTCDay() || 7;
    if (!calendar.weekdays.includes(weekday)) continue;
    const bounds = tradingDayBounds(date, calendar);
    const start = Math.max(range.start, bounds.start);
    const end = Math.min(range.end, bounds.end);
    if (start >= end) continue;
    const previous = ranges.at(-1);
    if (previous && start <= previous.end) previous.end = Math.max(end, previous.end);
    else ranges.push({ start, end });
  }
  return ranges;
}

export function emptyVolumeProfile(): VolumeProfileResult {
  return { rows: [], totalVolume: 0, poc: null, valueAreaLow: null, valueAreaHigh: null };
}

export function volumeProfileValueArea(rows: readonly ProfilePriceRow[], totalVolume: number, percent: number) {
  const compare = (a: number, b: number) => a - b > Math.max(a, b) * 1e-12;
  let poc = 0;
  for (let row = 1; row < rows.length; row++) if (compare(rows[row].volume, rows[poc].volume)) poc = row;
  let lower = poc, upper = poc, covered = rows[poc]?.volume ?? 0;
  while (compare(totalVolume * percent / 100, covered) && (lower > 0 || upper < rows.length - 1)) {
    if (lower === 0 || (upper < rows.length - 1 && compare(rows[upper + 1].volume, rows[lower - 1].volume))) covered += rows[++upper].volume;
    else covered += rows[--lower].volume;
  }
  return { poc, lower, upper };
}

/** Source extrema and individual volumes stay in the same integer tick space. */
export function volumeProfileAccumulator(low: number, high: number, tickSize: number, rowLimit = DEFAULT_VOLUME_PROFILE_ROWS) {
  const tick = (price: number) => Math.round(price / tickSize);
  const scaledPrice = (price: number) => {
    const scaled = price / tickSize;
    const nearest = Math.round(scaled);
    return Math.abs(scaled - nearest) <= Number.EPSILON * Math.max(1, Math.abs(scaled)) * 2 ? nearest : scaled;
  };
  const minimum = tick(low), maximum = tick(high);
  const span = maximum - minimum;
  if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || !Number.isSafeInteger(span) || span < 0) {
    throw new RangeError("Invalid volume profile price grid");
  }
  const rowsForWidth = (width: number) => Math.floor(maximum / width) - Math.floor(minimum / width) + 1;
  const preferredWidth = Math.floor(span / rowLimit) + 1;
  const width = rowsForWidth(preferredWidth) <= rowLimit ? preferredWidth : Math.ceil(span / (rowLimit - 1));
  const first = Math.floor(minimum / width);
  const count = Math.floor(maximum / width) - first + 1;
  const direct = new Float64Array(count);
  const difference = new Float64Array(count + 1);
  let totalVolume = 0;
  const price = (value: number) => Number((value * tickSize).toPrecision(15));
  const floor = (index: number) => (first + index) * width;
  return {
    add(lowPrice: number, highPrice: number, volume: number) {
      if (volume <= 0) return;
      let lo = Math.ceil(scaledPrice(lowPrice)), hi = Math.floor(scaledPrice(highPrice));
      // Some imported data can fall between exchange ticks.
      if (lo > hi) lo = hi = tick(lowPrice + (highPrice - lowPrice) / 2);
      const left = Math.floor(lo / width) - first, right = Math.floor(hi / width) - first;
      totalVolume += volume;
      if (left === right) { direct[left] += volume; return; }
      const perTick = volume / (hi - lo + 1);
      direct[left] += (floor(left + 1) - lo) * perTick;
      direct[right] += (hi - floor(right) + 1) * perTick;
      if (left + 1 < right) {
        difference[left + 1] += perTick * width;
        difference[right] -= perTick * width;
      }
    },
    finish(): VolumeProfileResult {
      if (totalVolume === 0) return emptyVolumeProfile();
      let interior = 0;
      const rows = Array.from({ length: count }, (_, index) => {
        interior += difference[index];
        direct[index] = Math.max(0, direct[index] + interior);
        return { low: price(Math.max(minimum, floor(index))),
          high: price(Math.min(maximum, floor(index + 1) - 1)), volume: direct[index] };
      });
      const { poc, lower, upper } = volumeProfileValueArea(rows, totalVolume, DEFAULT_VALUE_AREA_PERCENT);
      const pocTick = Math.max(minimum, floor(poc)) + Math.floor(
        (Math.min(maximum, floor(poc + 1) - 1) - Math.max(minimum, floor(poc))) / 2);
      return { rows, totalVolume, poc: price(pocTick), valueAreaLow: rows[lower].low, valueAreaHigh: rows[upper].high };
    },
  };
}
