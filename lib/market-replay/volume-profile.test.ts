import { describe, expect, it } from "vitest";
import { createMarketDrawingSchema, fixedVolumeProfileGeometry, resizeFixedVolumeProfileGeometry } from "./chart-drawings";
import { resolveDisplaySession } from "./chart-sessions";
import type { AggregatedMarketBarData } from "./types";
import {
  defaultVolumeProfilePreferences, parseVolumeProfilePreferences, profileDisplayRanges, profileSessionBounds,
  visibleProfileSessions, volumeProfileAccumulator, volumeProfileQuerySchema, volumeProfileValueArea, volumeProfileViewRanges,
} from "./volume-profile";
import { DEFAULT_VOLUME_PROFILE_STYLE, volumeProfileStyleSchema } from "./volume-profile-style";

describe("volume by price", () => {
  it("uses full opacity for previously saved line settings and validates new percentages", () => {
    const { opacity, ...legacyLine } = DEFAULT_VOLUME_PROFILE_STYLE.poc;
    expect(volumeProfileStyleSchema.parse({ ...DEFAULT_VOLUME_PROFILE_STYLE, poc: legacyLine }).poc.opacity).toBe(opacity);
    expect(volumeProfileStyleSchema.parse({ ...DEFAULT_VOLUME_PROFILE_STYLE, poc: { ...legacyLine, opacity: 0 } }).poc.opacity).toBe(0);
    expect(volumeProfileStyleSchema.safeParse({ ...DEFAULT_VOLUME_PROFILE_STYLE, poc: { ...legacyLine, opacity: 101 } }).success).toBe(false);
  });
  it("uses the chosen row budget and changes value-area coverage without rebinning", () => {
    const make = (rows: number) => {
      const accumulator = volumeProfileAccumulator(0, 1599, 1, rows);
      accumulator.add(0, 1599, 1600);
      return accumulator.finish();
    };
    const compact = make(24), dense = make(200);
    expect(compact.rows.length).toBeLessThanOrEqual(24);
    expect(dense.rows.length).toBe(200);
    expect(compact.totalVolume).toBe(dense.totalVolume);
    const narrow = volumeProfileValueArea(dense.rows, dense.totalVolume, 10);
    const full = volumeProfileValueArea(dense.rows, dense.totalVolume, 100);
    expect(narrow.poc).toBe(full.poc);
    expect(narrow.upper).toBeLessThan(full.upper);
    expect(full).toEqual({ poc: 0, lower: 0, upper: 199 });
  });
  it("allocates single prices and overlapping ranges, with deterministic ties", () => {
    const profile = volumeProfileAccumulator(100, 102, 0.5);
    profile.add(100, 102, 500);
    profile.add(101.5, 101.5, 100);
    profile.add(100.5, 100.5, 100);
    const result = profile.finish();
    expect(result.rows.map((row) => row.volume)).toEqual([100, 200, 100, 200, 100]);
    expect(result).toMatchObject({ totalVolume: 700, poc: 100.5, valueAreaLow: 100, valueAreaHigh: 101.5 });
  });

  it("matches an explicit tick-by-tick reference on wide ranges and negative prices", () => {
    const bars = [{ low: -29, high: 200, volume: 921 }, { low: -11, high: 61, volume: 32 }, { low: 87, high: 87, volume: 40 }];
    const accumulator = volumeProfileAccumulator(-29, 200, 1);
    for (const bar of bars) accumulator.add(bar.low, bar.high, bar.volume);
    const profile = accumulator.finish();
    expect(profile.rows.length).toBeLessThanOrEqual(48);
    for (const row of profile.rows) {
      const expected = bars.reduce((sum, bar) => sum + bar.volume * Math.max(0, Math.min(row.high, bar.high) - Math.max(row.low, bar.low) + 1)
        / (bar.high - bar.low + 1), 0);
      expect(row.volume).toBeCloseTo(expected, 9);
    }
    expect(profile.rows.reduce((sum, row) => sum + row.volume, 0)).toBeCloseTo(profile.totalVolume);
  });

  it("conserves the same total at second and minute resolution while price estimates differ", () => {
    const seconds = volumeProfileAccumulator(100, 102, 0.5);
    seconds.add(100, 100, 100);
    seconds.add(102, 102, 600);
    const minute = volumeProfileAccumulator(100, 102, 0.5);
    minute.add(100, 102, 700);
    expect(seconds.finish()).toMatchObject({ totalVolume: 700, poc: 102, valueAreaLow: 102, valueAreaHigh: 102 });
    expect(minute.finish()).toMatchObject({ totalVolume: 700, poc: 100, valueAreaLow: 100, valueAreaHigh: 101.5 });
  });

  it("omits price levels when the interval has zero total volume", () => {
    const profile = volumeProfileAccumulator(0, 0, 0.25);
    profile.add(0, 0, 0);
    expect(profile.finish()).toEqual({ rows: [], totalVolume: 0, poc: null, valueAreaLow: null, valueAreaHigh: null });
  });

  it("uses only in-range ticks and conserves off-grid single-price volume", () => {
    const profile = volumeProfileAccumulator(100.24, 101.24, 0.5);
    profile.add(100.24, 101.24, 100);
    profile.add(100.24, 100.24, 20);
    expect(profile.finish().rows).toEqual([
      { low: 100, high: 100, volume: 20 },
      { low: 100.5, high: 100.5, volume: 50 },
      { low: 101, high: 101, volume: 50 },
    ]);
  });
});

describe("profile time and range coordinates", () => {
  it("plans every visible day and derives earlier instances when the viewport moves left", () => {
    const us = defaultVolumeProfilePreferences(true).us;
    const view = (start: string, end: string) => visibleProfileSessions({ start: Date.parse(start), end: Date.parse(end) }, us);
    const first = view("2026-09-22", "2026-10-04"), older = view("2026-09-08", "2026-09-24");
    expect(first).toHaveLength(12);
    expect(older.map((item) => item.date)).toContain("2026-09-08");
    expect(older.map((item) => item.date)).not.toContain("2026-10-03");
    expect(volumeProfileViewRanges([
      { timestamp: "2026-09-01T10:00Z", bucketEnd: "2026-09-01T11:00Z" },
      { timestamp: "2026-10-01T10:00Z", bucketEnd: "2026-10-01T11:00Z" },
    ])).toHaveLength(2);
  });
  it("uses the Chicago clock on both sides of daylight saving and assigns overnight to the closing date", () => {
    const hours = { timeZone: "America/Chicago", start: 17 * 60, end: 9 * 60 };
    const spring = profileSessionBounds("2026-03-08", hours);
    expect(new Date(spring.start).toISOString()).toBe("2026-03-07T23:00:00.000Z");
    expect(new Date(spring.end).toISOString()).toBe("2026-03-08T14:00:00.000Z");
    const autumn = profileSessionBounds("2026-11-01", hours);
    expect(new Date(autumn.start).toISOString()).toBe("2026-10-31T22:00:00.000Z");
    expect(new Date(autumn.end).toISOString()).toBe("2026-11-01T15:00:00.000Z");
    expect(visibleProfileSessions({ start: spring.start, end: spring.start + 1 }, hours).map((item) => item.date)).toEqual(["2026-03-08"]);
  });

  it("intersects an overnight profile with regular hours and skips weekend dates", () => {
    const calendar = resolveDisplaySession({ symbol: "ES" } as Parameters<typeof resolveDisplaySession>[0], "RTH")!;
    const range = { start: Date.parse("2026-06-05T00:00Z"), end: Date.parse("2026-06-09T00:00Z") };
    expect(profileDisplayRanges(range, calendar).map(({ start, end }) => [new Date(start).toISOString(), new Date(end).toISOString()])).toEqual([
      ["2026-06-05T13:30:00.000Z", "2026-06-05T20:15:00.000Z"],
      ["2026-06-08T13:30:00.000Z", "2026-06-08T20:15:00.000Z"],
    ]);
  });

  it("keeps Sunday volume in continuous calendars and honors ISO weekdays in daily calendars", () => {
    const range = { start: Date.parse("2026-06-07T08:30Z"), end: Date.parse("2026-06-08T11:00Z") };
    const calendar = { timezone: "UTC", weekdays: [7], openMinute: 540, closeMinute: 600 };
    expect(profileDisplayRanges(range, { ...calendar, mode: "TWENTY_FOUR_SEVEN" })).toEqual([range]);
    expect(profileDisplayRanges(range, { ...calendar, mode: "DAILY_SESSION" })).toEqual([
      { start: Date.parse("2026-06-07T09:00Z"), end: Date.parse("2026-06-07T10:00Z") },
    ]);
  });

  it("looks across the repeated fall clock time for an already open overnight session", () => {
    const range = { start: Date.parse("2026-11-01T06:15Z"), end: Date.parse("2026-11-01T06:25Z") };
    const hours = { timeZone: "America/New_York", start: 90, end: 70 };
    expect(visibleProfileSessions(range, hours).map(({ date }) => date)).toEqual(["2026-11-02"]);
    expect(profileDisplayRanges(range, { mode: "OVERNIGHT_SESSION", timezone: hours.timeZone,
      openMinute: hours.start, closeMinute: hours.end, weekdays: [1, 7] })).toEqual([range]);
  });

  it("unions overlapping display intervals during the spring clock change", () => {
    const range = { start: Date.parse("2026-03-08T06:00Z"), end: Date.parse("2026-03-08T09:00Z") };
    expect(profileDisplayRanges(range, { mode: "OVERNIGHT_SESSION", timezone: "America/New_York",
      openMinute: 190, closeMinute: 170, weekdays: [1, 7] })).toEqual([range]);
  });

  it("retains the source endpoint of a partially formed column, regardless of click order", () => {
    const point = (firstSequence: number, lastSequence: number) => ({
      firstSequence, lastSequence, timestamp: "2026-06-05T13:30:00.000Z", bucketEnd: "2026-06-05T13:35:00.000Z",
    }) as AggregatedMarketBarData;
    const earlier = point(20, 24), forming = point(25, 26);
    const geometry = fixedVolumeProfileGeometry(forming, earlier);
    expect(geometry.start.sourceSequence).toBe(20);
    expect(geometry.end.sourceSequence).toBe(26);
    expect(fixedVolumeProfileGeometry(forming, forming).end.sourceSequence).toBe(26);
    expect(resizeFixedVolumeProfileGeometry(geometry, "start", point(30, 34))).toMatchObject({
      start: { sourceSequence: 26 }, end: { sourceSequence: 34 },
    });
    expect(createMarketDrawingSchema.safeParse({ type: "FIXED_VOLUME_PROFILE", geometry }).success).toBe(true);
    expect(createMarketDrawingSchema.safeParse({ type: "FIXED_VOLUME_PROFILE", geometry: { ...geometry,
      end: { ...geometry.end, sourceSequence: null } } }).success).toBe(false);
  });

  it("round-trips each session's style and keeps the existing session presets", () => {
    expect(parseVolumeProfilePreferences(null, true).us).toMatchObject({ enabled: true, timeZone: "America/Chicago", start: 510, end: 915 });
    const saved = defaultVolumeProfilePreferences(false);
    saved.asia = { enabled: true, timeZone: "Asia/Hong_Kong", start: 1425, end: 540,
      style: { ...saved.asia.style, rows: 65, valueAreaPercent: 80, barColor: "#008877" } };
    saved.europe.style.val = { ...saved.europe.style.val, visible: false, opacity: 25 };
    expect(parseVolumeProfilePreferences(JSON.stringify(saved), false)).toEqual(saved);
    expect(saved.us.style).toEqual(DEFAULT_VOLUME_PROFILE_STYLE);
  });

  it("copies a legacy shared style into independent session defaults without changing hours or visibility", () => {
    const legacy = { enabled: true,
      us: { enabled: false, timeZone: "America/New_York", start: 570, end: 960 },
      asia: { enabled: true, timeZone: "Asia/Hong_Kong", start: 1425, end: 540 },
      europe: { enabled: true, timeZone: "Europe/London", start: 420, end: 990 } };
    const style = { ...DEFAULT_VOLUME_PROFILE_STYLE, rows: 91, widthPercent: 55,
      poc: { ...DEFAULT_VOLUME_PROFILE_STYLE.poc, color: "#887733", pattern: "DOTTED" as const } };
    const migrated = parseVolumeProfilePreferences(JSON.stringify({ ...legacy, style }), false);
    expect(migrated).toEqual({ enabled: true, us: { ...legacy.us, style }, asia: { ...legacy.asia, style }, europe: { ...legacy.europe, style } });
    expect(migrated.us.style).not.toBe(migrated.asia.style);
    expect(migrated.asia.style.poc).not.toBe(migrated.europe.style.poc);
    const withoutStyle = parseVolumeProfilePreferences(JSON.stringify(legacy), false);
    expect(withoutStyle.asia).toEqual({ ...legacy.asia, style: DEFAULT_VOLUME_PROFILE_STYLE });
  });

  it("refuses blank sequence query parameters", () => {
    expect(volumeProfileQuerySchema.safeParse({ kind: "fixed", displaySession: "ETH", revealedSequence: "",
      fromSequence: "0", toSequence: "1" }).success).toBe(false);
  });
});
