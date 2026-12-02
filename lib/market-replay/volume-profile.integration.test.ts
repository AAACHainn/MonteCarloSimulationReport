import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => {
  const { createDatabaseClient } = await import("@/lib/sqlite-client.mjs");
  const { createSqliteFixture } = await import("@/scripts/database/sqlite-test-fixture");
  return { prisma: createDatabaseClient({ datasourceUrl: `file:${createSqliteFixture("volume-profile")}` }), replayDatabaseQueryCount: () => null };
});

import { GET } from "@/app/api/market-datasets/[id]/bars/volume-profile/route";
import { GET as listDrawings, POST as addDrawing } from "@/app/api/market-datasets/[id]/drawings/route";
import { PATCH as editDrawing, DELETE as deleteDrawing } from "@/app/api/market-datasets/[id]/drawings/[drawingId]/route";
import { POST as applyDrawingChanges } from "@/app/api/market-datasets/[id]/drawings/changes/route";
import { prisma } from "@/lib/db";
import type { VolumeProfileResponse } from "./volume-profile";
import { DEFAULT_VOLUME_PROFILE_STYLE } from "./volume-profile-style";
import { DEFAULT_TREND_LINE_STYLE } from "./chart-drawings";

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
