import { Prisma, type MarketDataset } from "@prisma/client";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { getReplayScope, loadReplayScope, ReplaySessionError } from "@/lib/replay-sessions/scope";
import { resolveDisplaySession } from "./chart-sessions";
import { datasetSourceInterval } from "./dataset";
import { historicalReplayEndSequence } from "./historical-playback";
import { aggregationSessionKey } from "./time-aggregation";
import type { DisplaySession } from "./types";
import {
  emptyVolumeProfile, MAX_VOLUME_PROFILE_DAYS, MAX_VOLUME_PROFILE_SOURCE_BARS, profileDisplayRanges, profileSessionBounds,
  volumeProfileAccumulator, type ProfileRequest, type ProfileTimeRange, type VolumeProfileResponse,
} from "./volume-profile";

type ProfileData = Pick<VolumeProfileResponse, "actual" | "sourceCount" | "missingCount" | "rows" | "totalVolume" |
  "poc" | "valueAreaLow" | "valueAreaHigh">;
type ProfileRead = { data: ProfileData; sourceRows: number; readMs: number; computeMs: number };
type SourceStats = { sourceCount: bigint; missingCount: bigint | null; low: number | null; high: number | null;
  firstSequence: number | null; lastSequence: number | null; firstTime: bigint | null; lastTime: bigint | null };
type SourceRow = { timestamp: Date; low: number; high: number; volume: number };
const cache = new Map<string, ProfileRead>();
const inFlight = new Map<string, Promise<ProfileRead>>();
const MAX_CACHE_ENTRIES = 256;
const MAX_SIMULTANEOUS_SCANS = 4;
const PAGE_SIZE = 4096;
const DAY_MS = 86_400_000;

const empty = (): ProfileData => ({ ...emptyVolumeProfile(), actual: null, sourceCount: 0, missingCount: 0 });
const tooLarge = () => new ReplaySessionError("VOLUME_PROFILE_LIMIT", 422, copy.marketReplay.volumeProfile.rangeLimit);
const invalid = () => new ReplaySessionError("INVALID_VOLUME_PROFILE", 400, copy.marketReplay.volumeProfile.invalid);
const version = (dataset: MarketDataset) => [dataset.dataVersion, dataset.historyVersion, dataset.priceTickSize, datasetSourceInterval(dataset)];

export async function serverRevealBound(dataset: MarketDataset, scope: NonNullable<ReturnType<typeof getReplayScope>>) {
  if (scope.mode === "RANDOM_TRAINING") {
    const round = scope.randomRoundNumber;
    const projection = await prisma.replayProjection.findFirst({
      where: {
        id: scope.projectionId, replaySessionId: scope.id, historyVersion: dataset.historyVersion,
        replaySession: { datasetId: dataset.id },
        ...(round === undefined ? { activeFor: { is: { id: scope.id } } }
          : { randomRound: { is: { replaySessionId: scope.id, number: round } } }),
      },
      select: { currentSequence: true },
    });
    if (!projection) throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
    // Both live commits and round closure save the cursor on this projection.
    return Math.min(dataset.barCount - 1, projection.currentSequence);
  }
  const [session, projection, round, progress] = await Promise.all([
    loadReplayScope(scope.id, dataset.id),
    prisma.replayProjection.findUnique({ where: { id: scope.projectionId },
      select: { replaySessionId: true, currentSequence: true, historyVersion: true } }),
    prisma.propPracticeRound.findUnique({ where: { projectionId: scope.projectionId }, select: { number: true, endSequence: true } }),
    prisma.replayProgress.findUnique({ where: { replaySessionId: scope.id }, select: { currentSequence: true } }),
  ]);
  const activeProjection = session.projectionId === scope.projectionId;
  if (!projection || projection.replaySessionId !== scope.id || projection.historyVersion !== dataset.historyVersion
    || (!activeProjection && (!round || scope.propRoundNumber !== round.number))) {
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  }
  return historicalReplayEndSequence({ barCount: dataset.barCount, roundEnd: round?.endSequence ?? null,
    projectionSequence: projection.currentSequence, progressSequence: progress?.currentSequence ?? null, activeProjection });
}

async function readProfile(datasetId: string, ranges: ProfileTimeRange[], startSequence: number, endSequence: number,
  priceTickSize: number, rows: number): Promise<ProfileRead> {
  const where = (range: ProfileTimeRange) => Prisma.sql`FROM "MarketBar" INDEXED BY "MarketBar_datasetId_timestamp_key"
    WHERE "datasetId" = ${datasetId} AND "timestamp" >= ${range.start} AND "timestamp" < ${range.end}
      AND "sequence" >= ${startSequence} AND "sequence" <= ${endSequence}`;
  let sourceCount = 0, missingCount = 0, low = Infinity, high = -Infinity;
  const readStarted = performance.now();
  let firstSequence = Infinity, lastSequence = -Infinity, firstTime = Infinity, lastTime = -Infinity;
  for (let offset = 0; offset < ranges.length; offset += 40) {
    const statements = ranges.slice(offset, offset + 40).map((range) =>
      Prisma.sql`SELECT "sequence", "timestamp", "low", "high", "volume" ${where(range)}`);
    const [stats] = await prisma.$queryRaw<SourceStats[]>(Prisma.sql`
      SELECT COUNT(*) AS "sourceCount", SUM(CASE WHEN "volume" IS NULL OR "volume" < 0 THEN 1 ELSE 0 END) AS "missingCount",
        MIN(CASE WHEN "volume" > 0 THEN "low" END) AS "low", MAX(CASE WHEN "volume" > 0 THEN "high" END) AS "high",
        MIN("sequence") AS "firstSequence", MAX("sequence") AS "lastSequence",
        CAST(MIN("timestamp") AS INTEGER) AS "firstTime", CAST(MAX("timestamp") AS INTEGER) AS "lastTime"
      FROM (${Prisma.join(statements, " UNION ALL ")} LIMIT ${MAX_VOLUME_PROFILE_SOURCE_BARS - sourceCount + 1})`);
    if (!Number(stats.sourceCount)) continue;
    sourceCount += Number(stats.sourceCount);
    if (sourceCount > MAX_VOLUME_PROFILE_SOURCE_BARS) throw tooLarge();
    missingCount += Number(stats.missingCount);
    low = Math.min(low, stats.low ?? Infinity);
    high = Math.max(high, stats.high ?? -Infinity);
    firstSequence = Math.min(firstSequence, Number(stats.firstSequence));
    lastSequence = Math.max(lastSequence, Number(stats.lastSequence));
    firstTime = Math.min(firstTime, Number(stats.firstTime));
    lastTime = Math.max(lastTime, Number(stats.lastTime));
  }
  let readMs = performance.now() - readStarted;
  let computeMs = 0;
  let sourceRows = sourceCount;
  const actual = sourceCount ? { firstSequence, lastSequence,
    firstTime: new Date(firstTime).toISOString(), lastTime: new Date(lastTime).toISOString() } : null;
  if (!actual || !Number.isFinite(low)) {
    return { data: { ...empty(), actual, sourceCount, missingCount }, sourceRows, readMs, computeMs };
  }
  let accumulator: ReturnType<typeof volumeProfileAccumulator>;
  try { accumulator = volumeProfileAccumulator(low, high, priceTickSize, rows); }
  catch { throw new ReplaySessionError("VOLUME_PROFILE_PRICE_GRID", 422, copy.marketReplay.volumeProfile.invalidGrid); }
  for (const range of ranges) {
    let start = range.start;
    for (;;) {
      const readPage = performance.now();
      const rows = await prisma.$queryRaw<SourceRow[]>(Prisma.sql`SELECT "timestamp", "low", "high", "volume"
        ${where({ start, end: range.end })} AND "volume" > 0 ORDER BY "timestamp" LIMIT ${PAGE_SIZE}`);
      readMs += performance.now() - readPage;
      sourceRows += rows.length;
      const computePage = performance.now();
      for (const row of rows) accumulator.add(row.low, row.high, row.volume);
      computeMs += performance.now() - computePage;
      if (rows.length < PAGE_SIZE) break;
      start = rows.at(-1)!.timestamp.getTime() + 1;
    }
  }
  const finalizeStarted = performance.now();
  const data = { ...accumulator.finish(), actual, sourceCount, missingCount };
  return { data, sourceRows, readMs, computeMs: computeMs + performance.now() - finalizeStarted };
}

async function profileRead(key: string, calculate: () => Promise<ProfileRead>) {
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return { ...cached, sourceRows: 0, readMs: 0, computeMs: 0, cache: "hit" };
  }
  const pending = inFlight.get(key);
  if (pending) return { ...await pending, sourceRows: 0, readMs: 0, computeMs: 0, cache: "shared" };
  if (inFlight.size >= MAX_SIMULTANEOUS_SCANS) throw new ReplaySessionError("VOLUME_PROFILE_BUSY", 429, copy.marketReplay.volumeProfile.busy);
  const work = calculate();
  inFlight.set(key, work);
  try {
    const result = await work;
    cache.set(key, result);
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    return { ...result, cache: "miss" };
  } finally { inFlight.delete(key); }
}

export async function getVolumeProfile(datasetId: string, projectionHeader: string | null, displaySession: DisplaySession,
  revealedSequence: number, input: ProfileRequest, rows: number) {
  const scope = getReplayScope();
  if (!scope || scope.projectionId !== projectionHeader || scope.propRoundNumber === 0 || scope.randomRoundNumber === 0) {
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  }
  const dataset = await prisma.marketDataset.findUnique({ where: { id: datasetId } });
  if (!dataset || dataset.status !== "READY") throw new ReplaySessionError("NOT_FOUND", 404, copy.marketReplay.datasetNotFound);
  const sourceSeconds = datasetSourceInterval(dataset);
  const calendar = resolveDisplaySession(dataset, displaySession);
  if (!calendar || !sourceSeconds) throw invalid();
  const serverBound = await serverRevealBound(dataset, scope);
  const endSequence = Math.min(serverBound, revealedSequence, input.kind === "fixed" ? Math.max(input.fromSequence, input.toSequence) : Infinity);
  const startSequence = input.kind === "fixed" ? Math.min(input.fromSequence, input.toSequence) : 0;
  const barTime = async (sequence: number) => (await prisma.marketBar.findUnique({
    where: { datasetId_sequence: { datasetId, sequence } }, select: { timestamp: true },
  }))?.timestamp.getTime();
  const cutoff = endSequence >= startSequence ? await barTime(endSequence) : undefined;
  let ranges: ProfileTimeRange[] = [];
  let developing = input.kind === "fixed" && endSequence < Math.max(input.fromSequence, input.toSequence);
  let outsideDisplaySession = false;
  if (input.kind === "session") {
    if (input.start === input.end) throw invalid();
    let range: ProfileTimeRange;
    try { range = profileSessionBounds(input.date, input); }
    catch { throw invalid(); }
    const allowed = profileDisplayRanges(range, calendar);
    outsideDisplaySession = allowed.length === 0 && displaySession === "RTH";
    developing = !outsideDisplaySession && (cutoff === undefined || cutoff + sourceSeconds * 1000 < (allowed.at(-1)?.end ?? range.end));
    if (cutoff !== undefined) {
      // Canonicalize the cache range to the last actual source record in each session segment.
      // A cursor on the final bar and a cursor after the close then share the same histogram.
      const bounded = allowed.map(({ start, end }) => ({ start, end: Math.min(end, cutoff + 1) })).filter(({ start, end }) => start < end);
      const actual = await Promise.all(bounded.map(async ({ start, end }) => {
        const tail = await prisma.marketBar.findFirst({
          where: { datasetId, sequence: { lte: endSequence }, timestamp: { gte: new Date(start), lt: new Date(end) } },
          select: { timestamp: true }, orderBy: { timestamp: "desc" },
        });
        return tail ? { start, end: tail.timestamp.getTime() + 1 } : null;
      }));
      ranges = actual.filter((range): range is ProfileTimeRange => range !== null);
    }
  } else if (cutoff !== undefined) {
    const start = await barTime(startSequence);
    if (start === undefined) throw invalid();
    if (cutoff - start >= MAX_VOLUME_PROFILE_DAYS * DAY_MS) throw tooLarge();
    ranges = profileDisplayRanges({ start, end: cutoff + 1 }, calendar);
    outsideDisplaySession = ranges.length === 0 && displaySession === "RTH";
  }

  const result = await profileRead(JSON.stringify([datasetId, version(dataset), aggregationSessionKey(calendar), ranges, rows]),
    () => readProfile(datasetId, ranges, startSequence, endSequence, dataset.priceTickSize, rows));
  const after = await prisma.marketDataset.findUnique({ where: { id: datasetId } });
  if (!after || after.status !== "READY" || JSON.stringify(version(after)) !== JSON.stringify(version(dataset))
    || endSequence > await serverRevealBound(after, scope)
    || (result.data.actual && (result.data.actual.firstSequence < startSequence || result.data.actual.lastSequence > endSequence))) {
    throw new ReplaySessionError("WINDOW_VERSION_CHANGED", 409, copy.marketReplay.windowChanged);
  }
  const response: VolumeProfileResponse = { ...result.data, sourceSeconds, developing, outsideDisplaySession };
  return { ...result, response };
}
