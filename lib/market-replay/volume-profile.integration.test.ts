import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sourceRead = vi.hoisted(() => ({ onComplete: undefined as (() => void) | undefined }));
vi.mock("@/lib/db", async () => {
  const { createDatabaseClient } = await import("@/lib/sqlite-client.mjs");
  const { createSqliteFixture } = await import("@/scripts/database/sqlite-test-fixture");
  const prisma = createDatabaseClient({ datasourceUrl: `file:${createSqliteFixture("volume-profile")}` }).$extends({
    query: { marketBar: { async findMany({ args, query }) {
      const rows = await query(args);
      sourceRead.onComplete?.();
      return rows;
    } } },
  });
  return { prisma, replayDatabaseQueryCount: () => null };
});

import { GET } from "@/app/api/market-datasets/[id]/bars/volume-profile/route";
import { POST as anchoredVwap } from "@/app/api/market-datasets/[id]/bars/anchored-vwap/route";
import type { AnchoredVwapQuery, AnchoredVwapResponse } from "./anchored-vwap";
import { GET as listDrawings, POST as addDrawing } from "@/app/api/market-datasets/[id]/drawings/route";
import { PATCH as editDrawing, DELETE as deleteDrawing } from "@/app/api/market-datasets/[id]/drawings/[drawingId]/route";
import { POST as applyDrawingChanges } from "@/app/api/market-datasets/[id]/drawings/changes/route";
import { prisma } from "@/lib/db";
import type { VolumeProfileResponse } from "./volume-profile";
import { DEFAULT_VOLUME_PROFILE_STYLE } from "./volume-profile-style";
import { DEFAULT_AVWAP_STYLE, DEFAULT_TREND_LINE_STYLE } from "./chart-drawings";
import { getAggregationBucket } from "./aggregation";
import { resolveDisplaySession } from "./chart-sessions";

const datasetId = "profile-es";
const secondCount = 24_300;
const firstOpen = Date.parse("2026-06-05T13:30Z");
const nextOpen = Date.parse("2026-06-08T13:30Z");
const latestSequence = secondCount * 2 + 1;
const scope = { replaySessionId: "profile-session", projection: "profile-projection" };
let fixture = "";

beforeAll(async () => {
  fixture = (await prisma.$queryRawUnsafe<Array<{ file: string }>>("PRAGMA database_list"))[0].file;
  await prisma.marketDataset.create({ data: { id: datasetId, name: "Profile", symbol: "ES", timeframe: "1s", sourceIntervalSeconds: 1,
    priceTickSize: 0.25, timezone: "UTC", startTime: new Date(firstOpen - 1000), endTime: new Date(nextOpen + secondCount * 1000),
    barCount: latestSequence + 1 } });
  await prisma.replaySession.create({ data: { id: scope.replaySessionId, datasetId, name: "Profile" } });
  await prisma.replayProjection.create({ data: { id: scope.projection, replaySessionId: scope.replaySessionId, status: "CURRENT",
    historyVersion: 1, currentSequence: latestSequence } });
  await prisma.replaySession.update({ where: { id: scope.replaySessionId }, data: { activeProjectionId: scope.projection } });
  await prisma.replayProgress.create({ data: { datasetId, replaySessionId: scope.replaySessionId, startSequence: 0,
    currentSequence: latestSequence, displayIntervalSeconds: 60 } });
  for (let offset = 0; offset <= latestSequence; offset += 1000) {
    await prisma.marketBar.createMany({ data: Array.from({ length: Math.min(1000, latestSequence + 1 - offset) }, (_, index) => {
      const sequence = offset + index;
      const time = sequence <= secondCount ? firstOpen + (sequence - 1) * 1000 : nextOpen + (sequence - secondCount - 1) * 1000;
      const volume = sequence === 1 ? null : sequence === 2 ? 0 : sequence === 0 || sequence === latestSequence ? 1000 : 1;
      const open = sequence === latestSequence ? 200 : 100 + (sequence % 13) * 0.25;
      return { datasetId, sequence, timestamp: new Date(time), open, low: open, high: open + 0.5, close: open, volume };
    }) });
  }
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  if (fixture.includes("volume-profile-")) rmSync(fixture, { force: true });
});

const context = { params: Promise.resolve({ id: datasetId }) };
const session = { kind: "session", date: "2026-06-05", timeZone: "America/Chicago", start: "510", end: "915" };
const fixed = { kind: "fixed", fromSequence: "0", toSequence: String(latestSequence) };
const query = (fields: Record<string, string>, options = {}) => GET(new Request(`http://localhost/api/volume-profile?${new URLSearchParams({
  replaySessionId: scope.replaySessionId, displaySession: "RTH", revealedSequence: String(latestSequence), ...fields,
})}`, { headers: { "X-Replay-Projection": scope.projection, ...options } }), context);
async function ready(response: Response) {
  const data = await response.json() as VolumeProfileResponse;
  expect(response.status, JSON.stringify(data)).toBe(200);
  return data;
}

const queryVwap = (input: Partial<AnchoredVwapQuery>, params = {}, projection = scope.projection, signal?: AbortSignal) =>
  anchoredVwap(new Request(`http://localhost/api/anchored-vwap?${new URLSearchParams({ replaySessionId: scope.replaySessionId, ...params })}`, {
    method: "POST", headers: { "X-Replay-Projection": projection, "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ anchorSequence: 0, displaySession: "RTH", revealedSequence: latestSequence, samples: [latestSequence], ...input }),
  }), context);

async function vwapResult(response: Response) {
  const data = await response.json() as AnchoredVwapResponse;
  expect(response.status, JSON.stringify(data)).toBe(200);
  return data;
}

describe("anchored VWAP with the actual SQLite reader", () => {
  it("uses source HLC3 and returns the same end value across sampling windows", async () => {
    const cold = await queryVwap({ samples: [1, 2, 3, secondCount, latestSequence - 1] });
    const data = await vwapResult(cold);
    expect(data.points.slice(0, 3)).toEqual([
      { sequence: 1, missing: 1, value: null, firstVolumeSequence: null },
      { sequence: 2, missing: 1, value: null, firstVolumeSequence: null },
      { sequence: 3, missing: 1, value: 100.75 + 0.5 / 3, firstVolumeSequence: 3 },
    ]);
    expect(data.points.at(-1)?.firstVolumeSequence).toBe(3);
    const prices = Array.from({ length: latestSequence - 3 }, (_, index) => 100 + ((index + 3) % 13) / 4 + 0.5 / 3);
    expect(data.points.at(-1)?.value).toBeCloseTo(prices.reduce((a, b) => a + b, 0) / prices.length, 9);
    const warm = await queryVwap({ samples: [latestSequence - 1] });
    expect((await vwapResult(warm)).points).toEqual(data.points.slice(-1));
    expect(warm.headers.get("X-Replay-Source-Rows")).toBe("0");
    const extended = await queryVwap({});
    expect((await vwapResult(extended)).points[0].value).toBe(data.points.at(-1)?.value);
    expect(extended.headers.get("X-Replay-Source-Rows")).toBe("1");
    const eth = await vwapResult(await queryVwap({ displaySession: "ETH" }));
    expect(eth.points[0].value).toBeGreaterThan(data.points.at(-1)!.value!);
    expect(eth.points[0].firstVolumeSequence).toBe(0);
    const shared = await queryVwap({ anchorSequence: 3, samples: [latestSequence - 1] });
    await vwapResult(shared);
    expect(Number(shared.headers.get("X-AVWAP-Cache-Hits"))).toBeGreaterThan(0);
    console.info(`AVWAP seconds cross-day cold: ${cold.headers.get("Server-Timing")}, cached: ${warm.headers.get("Server-Timing")}, increment: ${extended.headers.get("Server-Timing")}`);
  }, 30_000);

  it("caps points to page and service reveal limits even when a later checkpoint exists", async () => {
    expect((await queryVwap({ samples: [5, 4] })).status).toBe(400);
    expect((await queryVwap({}, {}, "stale")).status).toBe(409);
    expect((await vwapResult(await queryVwap({ samples: [1, 3, 4], revealedSequence: 3 }))).points.map(point => point.sequence)).toEqual([1, 3]);
    await prisma.replayProgress.update({ where: { replaySessionId: scope.replaySessionId }, data: { currentSequence: 2 } });
    try {
      expect(await vwapResult(await queryVwap({ samples: [1, 2, 3] }))).toMatchObject({
        through: 2, points: [{ sequence: 1, value: null }, { sequence: 2, value: null }],
      });
      expect((await vwapResult(await queryVwap({ anchorSequence: 3 }))).points).toEqual([]);
    } finally {
      await prisma.replayProgress.update({ where: { replaySessionId: scope.replaySessionId }, data: { currentSequence: latestSequence } });
    }
  });

  it("keeps a shared scan alive after the first request disconnects", async () => {
    const controller = new AbortController();
    let rowsRead = 0;
    sourceRead.onComplete = () => { if (++rowsRead === 1) controller.abort(); };
    try {
      const input = { anchorSequence: 4095, samples: [4097] };
      const leaving = queryVwap(input, {}, scope.projection, controller.signal);
      const staying = queryVwap(input);
      const results = await Promise.all([leaving, staying]);
      const [first, second] = await Promise.all(results.map(vwapResult));
      expect(controller.signal.aborted).toBe(true);
      expect(first).toEqual(second);
      expect(second.points).toEqual([{ sequence: 4097, value: expect.any(Number), missing: 0, firstVolumeSequence: 4095 }]);
      expect(rowsRead).toBe(2);
    } finally {
      sourceRead.onComplete = undefined;
    }
  });

  it("excludes source bars off the display session grid across daylight saving time", async () => {
    const dates = ["2025-07-07T13:30:00Z", "2026-01-05T14:33:00Z", "2026-07-06T13:30:00Z"].map(value => new Date(value));
    const dataset = await prisma.marketDataset.create({ data: { id: "vwap-rth-grid", name: "VWAP grid", symbol: "ES",
      timeframe: "9m", sourceIntervalSeconds: 540, timezone: "UTC", startTime: dates[0], endTime: dates[2], barCount: 3 } });
    const replay = await prisma.replaySession.create({ data: { datasetId: dataset.id, name: "VWAP grid" } });
    const projection = await prisma.replayProjection.create({ data: { replaySessionId: replay.id, status: "CURRENT",
      historyVersion: dataset.historyVersion, currentSequence: 2 } });
    await prisma.replaySession.update({ where: { id: replay.id }, data: { activeProjectionId: projection.id } });
    await prisma.replayProgress.create({ data: { datasetId: dataset.id, replaySessionId: replay.id, startSequence: 0,
      currentSequence: 2, displayIntervalSeconds: 540 } });
    await prisma.marketBar.createMany({ data: dates.map((timestamp, sequence) => {
      const price = [100, 1_000, 104][sequence];
      return { datasetId: dataset.id, sequence, timestamp, open: price, high: price, low: price, close: price, volume: sequence === 1 ? 500 : 1 };
    }) });
    const calendar = resolveDisplaySession(dataset, "RTH")!;
    expect(dates.map(date => Boolean(getAggregationBucket(date.getTime(), 540, 540, calendar)))).toEqual([true, false, true]);
    const result = await vwapResult(await anchoredVwap(new Request(`http://localhost/api/anchored-vwap?replaySessionId=${replay.id}`, {
      method: "POST", headers: { "X-Replay-Projection": projection.id, "Content-Type": "application/json" },
      body: JSON.stringify({ anchorSequence: 0, displaySession: "RTH", revealedSequence: 2, samples: [0, 2] }),
    }), { params: Promise.resolve({ id: dataset.id }) }));
    expect(result.points.map(point => point.value)).toEqual([100, 102]);
  });

  it("saves, edits and restores a single anchor in its original pane", async () => {
    const url = `http://localhost/api/drawings?replaySessionId=${scope.replaySessionId}`;
    const headers = { "X-Replay-Projection": scope.projection, "X-Replay-Drawing-Pane": "3" };
    const geometry = { anchor: { sourceSequence: 3, timestamp: new Date(firstOpen + 2000).toISOString(), price: 100.75 } };
    const created = await addDrawing(new Request(url, { method: "POST", headers, body: JSON.stringify({ type: "ANCHORED_VWAP", geometry }) }), context);
    expect(created.status).toBe(201);
    const { drawing } = await created.json();
    expect(drawing).toMatchObject({ geometry, style: DEFAULT_AVWAP_STYLE });
    const read = () => listDrawings(new Request(url, { headers }), context);
    expect(await (await read()).json()).toMatchObject({ drawings: [drawing] });
    await prisma.marketDrawing.update({ where: { id: drawing.id }, data: {
      style: JSON.stringify({ ...DEFAULT_AVWAP_STYLE, visible: false }),
    } });
    const legacyDrawing = (await (await read()).json()).drawings[0];
    expect(legacyDrawing.geometry).toEqual(geometry);
    expect(legacyDrawing.style).toEqual(DEFAULT_AVWAP_STYLE);
    expect(await (await listDrawings(new Request(url), context)).json()).toMatchObject({ drawings: [] });
    const item = { params: Promise.resolve({ id: datasetId, drawingId: drawing.id }) };
    const style = { ...DEFAULT_AVWAP_STYLE, lineStyle: "DOTTED", opacity: 60 };
    const updated = await editDrawing(new Request(url, { method: "PATCH", headers,
      body: JSON.stringify({ style: { ...style, visible: false } }),
    }), item);
    expect(updated.status).toBe(200);
    const saved = (await updated.json()).drawing;
    expect(saved.style).toEqual(style);
    const change = (before: unknown, after: unknown) => applyDrawingChanges(new Request(url, { method: "POST", headers,
      body: JSON.stringify({ changes: [{ id: drawing.id, before, after }] }),
    }), context);
    expect((await change(saved, null)).status).toBe(200);
    expect(await (await read()).json()).toMatchObject({ drawings: [] });
    expect((await change(null, saved)).status).toBe(200);
    expect(await (await read()).json()).toMatchObject({ drawings: [{ id: drawing.id, style }] });
  });
});

describe("volume profile with the actual SQLite reader", () => {
  it("computes a full second-level RTH session and reuses a completed interval across later cursors", async () => {
    const first = await query({ ...session, revealedSequence: String(secondCount) });
    const data = await ready(first);
    expect(data).toMatchObject({ sourceSeconds: 1, sourceCount: secondCount, missingCount: 1, totalVolume: secondCount - 2,
      developing: false, actual: { firstSequence: 1, lastSequence: secondCount, firstTime: "2026-06-05T13:30:00.000Z" } });
    expect(data.rows.reduce((sum, { volume }) => sum + volume, 0)).toBeCloseTo(data.totalVolume);
    expect(first.headers.get("X-Volume-Profile-Cache")).toBe("miss");
    expect(first.headers.get("Server-Timing")).toContain("vp_read");
    const cached = await query(session);
    expect(await ready(cached)).toEqual(data);
    expect(cached.headers.get("X-Volume-Profile-Cache")).toBe("hit");
    console.info(`seconds RTH ${secondCount}: ${first.headers.get("Server-Timing")}`);
  });

  it("filters a fixed range across trading days and reports ETH volume independently", async () => {
    const rth = await query(fixed);
    const filtered = await ready(rth);
    expect(filtered).toMatchObject({ sourceCount: secondCount * 2, totalVolume: secondCount * 2 - 2, actual: { firstSequence: 1, lastSequence: latestSequence - 1 } });
    const extended = await ready(await query({ ...fixed, displaySession: "ETH" }));
    expect(extended).toMatchObject({ sourceCount: secondCount * 2 + 2, totalVolume: secondCount * 2 + 1998 });
    console.info(`seconds cross-day RTH ${filtered.sourceCount}: ${rth.headers.get("Server-Timing")}`);
  });

  it("caches configured row counts separately and rejects invalid row budgets", async () => {
    const small = await query({ ...session, rows: "4" });
    const smallResult = await ready(small);
    const large = await query({ ...session, rows: "200" });
    const largeResult = await ready(large);
    expect(smallResult.rows.length).toBeLessThanOrEqual(4);
    expect(largeResult.rows.length).toBeGreaterThan(smallResult.rows.length);
    expect(largeResult.totalVolume).toBe(smallResult.totalVolume);
    expect(small.headers.get("X-Volume-Profile-Cache")).toBe("miss");
    expect(large.headers.get("X-Volume-Profile-Cache")).toBe("miss");
    expect((await query({ ...session, rows: "4" })).headers.get("X-Volume-Profile-Cache")).toBe("hit");
    expect((await query({ ...session, rows: "201" })).status).toBe(400);
  });

  it("rejects a stale projection and caps cached and uncached results to the smallest reveal boundary", async () => {
    expect((await query(fixed, { "X-Replay-Projection": "old" })).status).toBe(409);
    expect((await query({ ...fixed, replaySessionId: "unknown" })).status).toBe(404);
    expect(await ready(await query({ ...fixed, revealedSequence: "3" }))).toMatchObject(
      { sourceCount: 3, missingCount: 1, totalVolume: 1, developing: true, actual: { lastSequence: 3 } });
    await prisma.replayProgress.update({ where: { replaySessionId: scope.replaySessionId }, data: { currentSequence: 2 } });
    try {
      expect(await ready(await query(fixed))).toMatchObject({ sourceCount: 2, missingCount: 1, totalVolume: 0, actual: { lastSequence: 2 } });
    } finally {
      await prisma.replayProgress.update({ where: { replaySessionId: scope.replaySessionId }, data: { currentSequence: latestSequence } });
    }
  });

  it("serves two AVWAP anchors together with a fixed VP on the same revealed window", async () => {
    const through = latestSequence - 5;
    const [profile, a, b] = await Promise.all([
      query({ ...fixed, revealedSequence: String(through) }),
      queryVwap({ anchorSequence: 6, samples: [secondCount, through] }),
      queryVwap({ anchorSequence: secondCount + 4, samples: [secondCount + 4, through] }),
    ]);
    const [distribution, first, second] = await Promise.all([ready(profile), vwapResult(a), vwapResult(b)]);
    expect(distribution.actual?.lastSequence).toBe(through);
    expect(first.points.at(-1)).toMatchObject({ sequence: through });
    expect(second.points.at(-1)).toMatchObject({ sequence: through });
    expect(first.points.at(-1)!.value).not.toBe(second.points.at(-1)!.value);
  }, 30_000);

  it("reports a time window with no RTH overlap and rejects invalid time settings", async () => {
    expect(await ready(await query({ ...session, timeZone: "Asia/Tokyo", start: "540", end: "930" }))).toMatchObject(
      { outsideDisplaySession: true, sourceCount: 0, rows: [] });
    expect((await query({ ...session, date: "2026-02-31" })).status).toBe(400);
    expect((await query({ ...session, timeZone: "Not/AZone" })).status).toBe(400);
  });

  it("uses the frozen end of a selected self-funded round even after the active round advances", async () => {
    const roundSession = await prisma.replaySession.create({ data: { id: "profile-prop", datasetId, name: "Prop round", accountCategory: "PROP_PRACTICE" } });
    const old = await prisma.replayProjection.create({ data: { replaySessionId: roundSession.id, status: "RETIRED", historyVersion: 1, currentSequence: 40 } });
    const active = await prisma.replayProjection.create({ data: { replaySessionId: roundSession.id, status: "CURRENT", historyVersion: 1, currentSequence: latestSequence } });
    await prisma.replaySession.update({ where: { id: roundSession.id }, data: { activeProjectionId: active.id } });
    const template = await prisma.propPracticeTemplate.create({ data: {} });
    const version = await prisma.propPracticeTemplateVersion.create({ data: { templateId: template.id, version: 1, rules: "{}" } });
    await prisma.propPracticeAccount.create({ data: { replaySessionId: roundSession.id, templateVersionId: version.id, roundNumber: 2, state: "{}", snapshot: "{}" } });
    await prisma.propPracticeRound.create({ data: { replaySessionId: roundSession.id, number: 1, projectionId: old.id, startSequence: 0,
      endSequence: 12, endedAt: new Date(), state: "{}", snapshot: "{}" } });
    const oldResult = await query({ ...fixed, replaySessionId: roundSession.id, propRound: "1" }, { "X-Replay-Projection": old.id });
    expect(await ready(oldResult)).toMatchObject({ actual: { lastSequence: 12 }, developing: true });
    expect(await vwapResult(await queryVwap({ samples: [12, 13, latestSequence] }, { replaySessionId: roundSession.id, propRound: "1" }, old.id)))
      .toMatchObject({ through: 12, points: [{ sequence: 12 }] });
    const invalid = await query({ ...fixed, replaySessionId: roundSession.id, propRound: "1" }, { "X-Replay-Projection": active.id });
    expect(invalid.status).toBe(409);
  });

  it("persists fixed profile drawings through the shared collection and isolates chart panes", async () => {
    const geometry = { start: { sourceSequence: 1, timestamp: new Date(firstOpen).toISOString(), price: 0 },
      end: { sourceSequence: 3, timestamp: new Date(firstOpen + 2000).toISOString(), price: 0 } };
    const url = `http://localhost/api/drawings?replaySessionId=${scope.replaySessionId}`;
    const headers = { "X-Replay-Projection": scope.projection, "X-Replay-Drawing-Pane": "2" };
    const created = await addDrawing(new Request(url, { method: "POST", headers, body: JSON.stringify({ type: "FIXED_VOLUME_PROFILE", geometry }) }), context);
    expect(created.status).toBe(201);
    const { drawing } = await created.json();
    expect(drawing.geometry).toEqual(geometry);
    await prisma.marketDrawing.update({ where: { id: drawing.id }, data: { style: JSON.stringify(DEFAULT_TREND_LINE_STYLE) } });
    const read = await listDrawings(new Request(url, { headers }), context);
    expect(await read.json()).toMatchObject({ drawings: [{ id: drawing.id, type: "FIXED_VOLUME_PROFILE", geometry, style: DEFAULT_VOLUME_PROFILE_STYLE }] });
    expect(await (await listDrawings(new Request(url), context)).json()).toMatchObject({ drawings: [] });
    const item = { params: Promise.resolve({ id: datasetId, drawingId: drawing.id }) };
    const historyChange = (before: unknown, after: unknown) => applyDrawingChanges(new Request(url, { method: "POST", headers,
      body: JSON.stringify({ changes: [{ id: drawing.id, before, after }] }),
    }), context);
    expect((await historyChange(drawing, null)).status).toBe(200);
    expect(await (await listDrawings(new Request(url, { headers }), context)).json()).toMatchObject({ drawings: [] });
    expect((await historyChange(null, drawing)).status).toBe(200);
    expect(await (await listDrawings(new Request(url, { headers }), context)).json()).toMatchObject({ drawings: [{ id: drawing.id }] });
    const style = { ...DEFAULT_VOLUME_PROFILE_STYLE, rows: 80, valueAreaPercent: 82, widthPercent: 70, barColor: "#123456",
      val: { ...DEFAULT_VOLUME_PROFILE_STYLE.val, visible: false, opacity: 42 } };
    const styled = await editDrawing(new Request(url, { method: "PATCH", headers, body: JSON.stringify({ style }) }), item);
    expect(styled.status).toBe(200);
    const result = await styled.json();
    expect(result.drawing.style).toEqual(style);
    expect((await historyChange(result.drawing, result.historyBefore)).status).toBe(200);
    expect((await historyChange(result.historyBefore, result.drawing)).status).toBe(200);
    expect((await editDrawing(new Request(url, { method: "PATCH", headers, body: JSON.stringify({ geometry: {
      ...geometry, end: { ...geometry.end, sourceSequence: 4 },
    } }) }), item)).status).toBe(200);
    expect((await deleteDrawing(new Request(url, { method: "DELETE", headers }), item)).status).toBe(200);
  });
});
