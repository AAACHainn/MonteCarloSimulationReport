import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { getReplayScope, ReplaySessionError } from "@/lib/replay-sessions/scope";

/** Rank the full result before applying chart windows, filters or pagination. */
export async function withReplayJournalDisplayNumbers<T extends { id: string; accountNo: number }>(
  entries: T[], projectionId = getReplayScope()?.projectionId, db: Prisma.TransactionClient = prisma,
): Promise<T[]> {
  // Unscoped internal legacy readers keep their original identity semantics.
  if (!entries.length || !projectionId) return entries;
  const scope = getReplayScope();
  const projections = scope?.projectionId === projectionId ? scope.journalProjectionIds ?? [projectionId] : [projectionId];
  if (!projections.length) return entries;
  const randomRows = scope && scope.mode !== "RANDOM_TRAINING" ? [] : await db.$queryRaw<Array<{
    id: string; accountNo: number | bigint; randomRoundNumber: number | bigint; replayProjectionId: string; roundEndSequence: number | bigint;
  }>>`
    SELECT e.id, e.accountNo, r.number AS randomRoundNumber, r.projectionId AS replayProjectionId,
      COALESCE(r.endSequence, p.currentSequence) AS roundEndSequence
    FROM ReplayJournalEntry e JOIN RandomTrainingRound r ON r.projectionId = e.projectionId
    JOIN ReplayProjection p ON p.id = r.projectionId
    WHERE e.projectionId IN (${Prisma.join(projections)})
  `;
  if (randomRows.length) {
    const records = new Map(randomRows.map(row => [row.id, row]));
    return entries.map(entry => {
      const row = records.get(entry.id);
      if (!row) throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
      return { ...entry, accountNo: Number(row.accountNo), randomRoundNumber: Number(row.randomRoundNumber),
        replayProjectionId: row.replayProjectionId, roundEndSequence: Number(row.roundEndSequence) };
    });
  }
  const rows = scope?.accountCategory !== "PROP_PRACTICE" ? await db.$queryRaw<Array<{ id: string; displayNo: bigint | number; roundNumber?: number | null }>>`
    SELECT id, ROW_NUMBER() OVER (
      PARTITION BY journalSessionId ORDER BY accountNo ASC, id ASC
    ) AS displayNo
    FROM ReplayJournalEntry WHERE projectionId = ${projectionId}
  ` : await db.$queryRaw<Array<{ id: string; displayNo: bigint | number; roundNumber?: number | null }>>`
    SELECT e.id, r.number AS roundNumber, ROW_NUMBER() OVER (
      PARTITION BY e.journalSessionId ORDER BY e.accountNo ASC, e.id ASC
    ) AS displayNo
    FROM ReplayJournalEntry e LEFT JOIN PropPracticeRound r ON r.projectionId=e.projectionId
    WHERE e.projectionId IN (${Prisma.join(projections)})
  `;
  const numbers = new Map(rows.map((row) => [row.id, row]));
  return entries.map((entry) => {
    const row = numbers.get(entry.id);
    if (row === undefined) throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
    // Only the read model changes. Stored IDs, numbering and associations stay stable.
    return { ...entry, accountNo: Number(row.displayNo), ...(row.roundNumber ? { propRoundNumber: row.roundNumber } : {}) };
  });
}
