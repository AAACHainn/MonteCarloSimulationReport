import { randomInt } from "node:crypto";
import { Prisma, type MarketDataset } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { tradingDateAt, tradingSessionBounds } from "@/lib/market-replay/aggregation";
import { resolveDisplaySession } from "@/lib/market-replay/chart-sessions";
import { datasetSourceInterval } from "@/lib/market-replay/dataset";
import type { DisplaySession } from "@/lib/market-replay/types";
import { sqliteWriteTransaction } from "@/lib/sqlite-write";
import { projectionRecordId } from "./identity";
import { assertReplayWritable, getReplayScope, ReplaySessionError } from "./scope";

type CandidateDay = { tradingDay: string; sequence: number | null };
export function randomTrainingCandidate(days: CandidateDay[], previous?: string, pick = randomInt) {
  const eligible = days.slice(1, -1).filter((day): day is { tradingDay: string; sequence: number } => day.sequence !== null);
  const alternatives = eligible.filter(day => day.tradingDay !== previous);
  const pool = alternatives.length ? alternatives : eligible;
  return pool.length ? pool[pick(pool.length)] : null;
}

export async function selectRandomTrainingStart(db: Prisma.TransactionClient, dataset: MarketDataset, displaySession: DisplaySession, previous?: string) {
  const full = resolveDisplaySession(dataset, "ETH");
  const display = resolveDisplaySession(dataset, displaySession);
  const sourceSeconds = datasetSourceInterval(dataset);
  if (!full || !display || !sourceSeconds) throw new ReplaySessionError("RANDOM_CALENDAR", 400, copy.replaySessions.randomNoDays);
  const first = await db.marketBar.findFirst({ where: { datasetId: dataset.id }, orderBy: { timestamp: "asc" }, select: { timestamp: true } });
  const last = await db.marketBar.findFirst({ where: { datasetId: dataset.id }, orderBy: { timestamp: "desc" }, select: { timestamp: true } });
  const days: CandidateDay[] = [];
  if (first && last) {
    const dateStamp = (timestamp: Date) => {
      const { year, month, day } = tradingDateAt(timestamp.getTime(), full);
      return Date.UTC(year, month - 1, day);
    };
    let rows: Prisma.Sql[] = [];
    async function readDays() {
      if (!rows.length) return;
      const result = await db.$queryRaw<Array<{ tradingDay: string; sequence: number | bigint | null }>>`
        WITH days(tradingDay, fullStart, fullEnd, displayStart, displayEnd, alignment) AS (VALUES ${Prisma.join(rows)})
        SELECT tradingDay,
          (SELECT sequence FROM MarketBar WHERE datasetId = ${dataset.id}
            AND timestamp >= displayStart AND timestamp < displayEnd
            AND (timestamp - alignment) % ${sourceSeconds! * 1000} = 0
            ORDER BY timestamp LIMIT 1) AS sequence
        FROM days WHERE EXISTS (
          SELECT 1 FROM MarketBar WHERE datasetId = ${dataset.id} AND timestamp >= fullStart AND timestamp < fullEnd
        ) ORDER BY tradingDay`;
      days.push(...result.map(row => ({ tradingDay: row.tradingDay, sequence: row.sequence === null ? null : Number(row.sequence) })));
      rows = [];
    }
    const end = dateStamp(last.timestamp);
    for (let stamp = dateStamp(first.timestamp); stamp <= end; stamp += 86_400_000) {
      const utc = new Date(stamp);
      const date = { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
      const bounds = tradingSessionBounds(date, full);
      if (!bounds) continue;
      const chosen = tradingSessionBounds(date, display);
      rows.push(Prisma.sql`(${utc.toISOString().slice(0, 10)}, ${bounds.start}, ${bounds.end},
        ${chosen?.start ?? null}, ${chosen?.end ?? null}, ${display.mode === "TWENTY_FOUR_SEVEN" ? 0 : chosen?.start ?? null})`);
      if (rows.length === 100) await readDays();
    }
    await readDays();
  }
  const selected = randomTrainingCandidate(days, previous);
  if (!selected) throw new ReplaySessionError("RANDOM_NO_DAYS", 409, copy.replaySessions.randomNoDays);
  return selected;
}

export const nextRandomRoundSchema = z.object({
  expectedVersion: z.number().int().positive(),
  expectedProjectionId: z.string().min(1).max(128),
  requestId: z.string().min(1).max(128),
}).strict();

export async function nextRandomRound(input: z.infer<typeof nextRandomRoundSchema>) {
  const scope = getReplayScope()!;
  const conflict = () => new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  return sqliteWriteTransaction(prisma, async tx => {
    const prior = await tx.randomTrainingRound.findUnique({ where: { replaySessionId_requestId: { replaySessionId: scope.id, requestId: input.requestId } } });
    if (prior) {
      if (prior.previousVersion !== input.expectedVersion || prior.previousProjectionId !== input.expectedProjectionId) throw conflict();
      return { number: prior.number, projectionId: prior.projectionId, tradingDay: prior.tradingDay };
    }
    if (scope.version !== input.expectedVersion || scope.projectionId !== input.expectedProjectionId) throw conflict();
    await assertReplayWritable(tx);
    const owner = await tx.replaySession.findUniqueOrThrow({ where: { id: scope.id }, include: { dataset: true, progress: true } });
    if (owner.mode !== "RANDOM_TRAINING" || owner.accountCategory !== "STANDARD" || !owner.progress || owner.dataset.status !== "READY") {
      throw new ReplaySessionError("MODE_NOT_ALLOWED", 409, copy.replaySessions.modeBlocked);
    }
    const old = await tx.randomTrainingRound.findUniqueOrThrow({ where: { projectionId: scope.projectionId } });
    const account = await tx.paperTradingSession.findUnique({ where: { projectionId: scope.projectionId } });
    if (account && (account.netQuantity !== 0 || account.activeCycleKey
      || await tx.paperPositionLot.count({ where: { sessionId: account.id, remainingQuantity: { gt: 0 } } })
      || await tx.paperOrder.count({ where: { sessionId: account.id, status: "PENDING" } }))) {
      throw new ReplaySessionError("RANDOM_NOT_FLAT", 409, copy.replaySessions.randomNotFlat);
    }
    const { tradingDay, sequence } = await selectRandomTrainingStart(tx, owner.dataset, owner.progress.displaySession as DisplaySession, old.tradingDay);
    const endSequence = owner.progress.currentSequence;
    await tx.randomTrainingRound.update({ where: { id: old.id }, data: { endSequence } });
    await tx.replayProjection.update({ where: { id: scope.projectionId }, data: { status: `RANDOM_ROUND_${old.number}`, currentSequence: endSequence } });
    const projection = await tx.replayProjection.create({ data: {
      replaySessionId: scope.id, status: "CURRENT", historyVersion: owner.dataset.historyVersion, currentSequence: sequence - 1,
    } });
    const round = await tx.randomTrainingRound.create({ data: {
      replaySessionId: scope.id, projectionId: projection.id, number: old.number + 1, tradingDay, startSequence: sequence,
      requestId: input.requestId, previousVersion: input.expectedVersion, previousProjectionId: input.expectedProjectionId,
    } });
    if (account) {
      const { id: oldId, createdAt, updatedAt, ...fundsAndStats } = account;
      void oldId; void createdAt; void updatedAt;
      await tx.paperTradingSession.create({ data: { ...fundsAndStats,
        id: projectionRecordId(projection.id, `account_${scope.id}`), projectionId: projection.id,
        lastProcessedSequence: sequence - 1, version: account.version + 1,
      } });
      await tx.userWalletAllocation.updateMany({ where: { projectionId: scope.projectionId }, data: { projectionId: projection.id } });
    }
    await tx.replayProgress.update({ where: { replaySessionId: scope.id }, data: {
      startSequence: sequence, currentSequence: sequence - 1, generation: { increment: 1 }, syncVersion: { increment: 1 },
      lastSyncRequestId: null, lastSyncResponse: null,
    } });
    await tx.replaySession.update({ where: { id: scope.id }, data: { activeProjectionId: projection.id, version: { increment: 1 } } });
    return { number: round.number, projectionId: projection.id, tradingDay };
  });
}
