import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { getReplayScope, ReplaySessionError } from "@/lib/replay-sessions/scope";
import { aggregationSessionBoundsAt } from "./aggregation";
import { datasetSourceInterval } from "./dataset";
import { resolveDisplaySession } from "./chart-sessions";
import { aggregationSessionKey } from "./time-aggregation";
import { serverRevealBound } from "./volume-profile-server";
import { profileDisplayRanges } from "./volume-profile";
import { REPLAY_WINDOW_READ_ROW_BUDGET, type TradingSessionConfig } from "./types";
import { addVwapBar, emptyVwapTotals, mergeVwapTotals, vwapPoint, type VwapTotals,
  type AnchoredVwapQuery, type AnchoredVwapResponse } from "./anchored-vwap";

const BLOCK = 4096;
const MAX_SCANS = 2;
const messages = copy.marketReplay.anchoredVwap;
const blocks = new Map<string, VwapTotals>();
const checkpoints = new Map<string, Map<number, VwapTotals>>();
const inFlight = new Map<string, ReturnType<typeof scan>>();

function remember<K, V>(map: Map<K, V>, key: K, value: V, capacity: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > capacity) map.delete(map.keys().next().value!);
}

async function scan(datasetId: string, version: string, calendar: TradingSessionConfig,
  sourceSeconds: number, anchor: number, samples: number[]) {
  const started = performance.now();
  let readMs = 0, rows = 0, cacheHits = 0, through = anchor - 1;
  let total = emptyVwapTotals(), index = 0;
  const sourceMs = sourceSeconds * 1_000;
  const continuous = calendar.mode === "TWENTY_FOUR_SEVEN";
  let sessionBounds: ReturnType<typeof aggregationSessionBoundsAt> = null;
  const points: AnchoredVwapResponse["points"] = [];
  if (!samples.length) return { points, pending: false, rows, readMs, cacheHits, computeMs: 0 };
  const checkpointsKey = JSON.stringify([version, anchor]);
  const saved = checkpoints.get(checkpointsKey) ?? new Map<number, VwapTotals>();
  remember(checkpoints, checkpointsKey, saved, 64);
  for (const [sequence, state] of saved) {
    if (sequence > through && sequence <= samples[0]) { through = sequence; total = state; }
  }
  if (through === samples[0]) { points.push(vwapPoint(through, total)); index++; }
  const end = samples.at(-1)!;
  while (through < end && rows < REPLAY_WINDOW_READ_ROW_BUDGET) {
    const start = through + 1;
    const blockEnd = start - start % BLOCK + BLOCK - 1;
    const stop = Math.min(end, blockEnd, start + REPLAY_WINDOW_READ_ROW_BUDGET - rows - 1);
    const whole = start % BLOCK === 0 && stop === blockEnd;
    const key = JSON.stringify([version, start]);
    const cached = whole && samples[index] >= stop ? blocks.get(key) : undefined;
    if (cached) {
      cacheHits++;
      remember(blocks, key, cached, 16384);
      total = mergeVwapTotals(total, cached);
    } else {
      const readStarted = performance.now();
      const source = await prisma.marketBar.findMany({
        where: { datasetId, sequence: { gte: start, lte: stop } },
        orderBy: { sequence: "asc" },
        select: { sequence: true, timestamp: true, high: true, low: true, close: true, volume: true },
      });
      readMs += performance.now() - readStarted;
      rows += source.length;
      const ranges = source.length ? profileDisplayRanges({
        start: source[0].timestamp.getTime(), end: source.at(-1)!.timestamp.getTime() + 1,
      }, calendar) : [];
      let rangeIndex = 0;
      const part = emptyVwapTotals();
      const publishUntil = (boundary: number) => {
        while (index < samples.length && samples[index] <= boundary) {
          const snapshot = mergeVwapTotals(total, part);
          const sequence = samples[index++];
          points.push(vwapPoint(sequence, snapshot));
          remember(saved, sequence, snapshot, 1024);
        }
      };
      for (const row of source) {
        publishUntil(row.sequence - 1);
        const timestamp = row.timestamp.getTime();
        while (rangeIndex < ranges.length && timestamp >= ranges[rangeIndex].end) rangeIndex++;
        const range = ranges[rangeIndex];
        if (!range || timestamp < range.start) continue;
        if (!continuous && (!sessionBounds || timestamp >= sessionBounds.end)) {
          sessionBounds = aggregationSessionBoundsAt(timestamp, calendar);
        }
        const origin = continuous ? 0 : sessionBounds && timestamp < sessionBounds.end ? sessionBounds.start : null;
        if (origin != null && timestamp >= origin && (timestamp - origin) % sourceMs === 0) addVwapBar(part, row);
      }
      publishUntil(stop);
      if (whole) remember(blocks, key, part, 16384);
      total = mergeVwapTotals(total, part);
    }
    through = stop;
    if (samples[index] === through) { points.push(vwapPoint(through, total)); index++; }
  }
  remember(saved, through, total, 1024);
  return { points, pending: through < end, rows, readMs, cacheHits, computeMs: performance.now() - started - readMs };
}

export async function readAnchoredVwap(datasetId: string, projectionHeader: string | null, input: AnchoredVwapQuery) {
  const scope = getReplayScope();
  if (!scope || scope.projectionId !== projectionHeader || scope.propRoundNumber === 0 || scope.randomRoundNumber === 0)
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  const dataset = await prisma.marketDataset.findUnique({ where: { id: datasetId } });
  if (!dataset || dataset.status !== "READY") throw new ReplaySessionError("NOT_FOUND", 404, copy.marketReplay.datasetNotFound);
  const sourceSeconds = datasetSourceInterval(dataset);
  const calendar = resolveDisplaySession(dataset, input.displaySession);
  if (!calendar || !sourceSeconds) throw new ReplaySessionError("INVALID_AVWAP", 400, messages.invalid);
  const through = Math.min(await serverRevealBound(dataset, scope), input.revealedSequence, input.samples.at(-1)!);
  const samples = input.samples.filter(sample => sample >= input.anchorSequence && sample <= through);
  const version = JSON.stringify([datasetId, dataset.historyVersion, sourceSeconds, aggregationSessionKey(calendar)]);
  const key = JSON.stringify([version, dataset.dataVersion, scope.id, scope.projectionId, input.anchorSequence, samples]);
  let pending = inFlight.get(key);
  if (!pending) {
    if (inFlight.size >= MAX_SCANS) throw new ReplaySessionError("AVWAP_BUSY", 429, messages.busy);
    // The row budget bounds this shared scan, even if a caller disconnects.
    pending = scan(datasetId, version, calendar, sourceSeconds, input.anchorSequence, samples).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  const result = await pending;
  const current = await prisma.marketDataset.findUnique({ where: { id: datasetId } });
  if (!current || current.status !== "READY" || current.dataVersion !== dataset.dataVersion
    || current.historyVersion !== dataset.historyVersion || through > await serverRevealBound(current, scope))
    throw new ReplaySessionError("WINDOW_VERSION_CHANGED", 409, copy.marketReplay.windowChanged);
  const response: AnchoredVwapResponse = { points: result.points, pending: result.pending, through, sourceSeconds };
  return { ...result, response };
}
