import { sqliteErrorResponse } from "@/lib/sqlite-write-response";
import { parseTrainingGate, type TrainingGateState } from "@/lib/paper-trading/training-gate";
import { AsyncLocalStorage } from "node:async_hooks";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { projectionRecordId } from "./identity";
import { isTrainingMode, type ReplaySessionMode } from "./types";

export type ReplayScope = {
  id: string;
  datasetId: string;
  projectionId: string;
  mode: ReplaySessionMode;
  status: string;
  version: number;
  trainingGate?: TrainingGateState | null;
  accountCategory?: string;
  propRoundNumber?: number;
  randomRoundNumber?: number;
  randomRoundId?: string;
  journalProjectionIds?: string[];
};

export class ReplaySessionError extends Error {
  constructor(public code: string, public status: number, message: string) { super(message); }
}

const storage = new AsyncLocalStorage<ReplayScope>();
export const getReplayScope = () => storage.getStore();
export const storageId = (id: string) => projectionRecordId(getReplayScope()?.projectionId, id);
export const runWithReplayScope = <T>(scope: ReplayScope, work: () => T): T => storage.run(scope, work);

// Null scope is reserved for legacy fixtures and internal compatibility readers.
// Every public trading route requires an explicit session before using these filters.
export function progressWhere(datasetId: string) {
  return { datasetId, replaySessionId: getReplayScope()?.id ?? null };
}
export function accountWhere(datasetId: string) {
  return { datasetId, projectionId: getReplayScope()?.projectionId ?? null };
}
export function entryProjectionWhere() {
  const scope = getReplayScope();
  return scope ? { projectionId: scope.journalProjectionIds ? { in: scope.journalProjectionIds } : scope.projectionId } : {};
}

/** Round selection changes only the read/annotation scope, never active trading identity. */
export async function loadPropRoundScope(scope: ReplayScope, number: number): Promise<ReplayScope> {
  if (scope.accountCategory !== "PROP_PRACTICE" || !Number.isSafeInteger(number) || number < 0) throw new ReplaySessionError("PROP_ROUND_INVALID", 404, copy.propPractice.roundMissing);
  if (number === 0) {
    const rounds = await prisma.propPracticeRound.findMany({ where: { replaySessionId: scope.id }, select: { projectionId: true } });
    return { ...scope, propRoundNumber: 0, journalProjectionIds: rounds.map(round => round.projectionId) };
  }
  const round = await prisma.propPracticeRound.findUnique({ where: { replaySessionId_number: { replaySessionId: scope.id, number } } });
  if (!round) throw new ReplaySessionError("PROP_ROUND_INVALID", 404, copy.propPractice.roundMissing);
  return { ...scope, projectionId: round.projectionId, propRoundNumber: number, trainingGate: parseTrainingGate(round.trainingGate), status: "ARCHIVED" };
}
export function drawingScopeWhere() {
  const scope = getReplayScope();
  return { replaySessionId: scope?.id ?? null, randomRoundId: scope?.randomRoundId ?? null };
}
export async function loadRandomRoundScope(scope: ReplayScope, number: number): Promise<ReplayScope> {
  if (scope.mode !== "RANDOM_TRAINING" || !Number.isSafeInteger(number) || number < 0) throw new ReplaySessionError("ROUND_INVALID", 404, copy.replaySessions.missing);
  if (number === 0) {
    const rounds = await prisma.randomTrainingRound.findMany({ where: { replaySessionId: scope.id }, select: { projectionId: true } });
    return { ...scope, randomRoundNumber: 0, journalProjectionIds: rounds.map(round => round.projectionId) };
  }
  const round = await prisma.randomTrainingRound.findUnique({ where: { replaySessionId_number: { replaySessionId: scope.id, number } } });
  if (!round) throw new ReplaySessionError("ROUND_INVALID", 404, copy.replaySessions.missing);
  return { ...scope, projectionId: round.projectionId, randomRoundId: round.id, randomRoundNumber: number, status: "ARCHIVED" };
}
export function journalScopeWhere() {
  const scope = getReplayScope();
  return scope ? { replaySessionId: scope.id } : {};
}

export async function loadReplayScope(id: string, datasetId?: string): Promise<ReplayScope> {
  const session = await prisma.replaySession.findUnique({ where: { id }, include: { activeProjection: { select: { randomRound: { select: { id: true } } } } } });
  if (!session || !session.activeProjectionId || (datasetId && session.datasetId !== datasetId)) {
    throw new ReplaySessionError("SESSION_NOT_FOUND", 404, copy.replaySessions.missing);
  }
  return {
    id: session.id, datasetId: session.datasetId, projectionId: session.activeProjectionId,
    mode: session.mode as ReplayScope["mode"], status: session.status, version: session.version,
    trainingGate: isTrainingMode(session.mode) ? parseTrainingGate(session.trainingGate) : null,
    randomRoundId: session.activeProjection?.randomRound?.id,
    accountCategory: session.accountCategory,
  };
}

export async function assertReplayWritable(tx: Prisma.TransactionClient, checkHistory = true) {
  const scope = getReplayScope();
  if (!scope) return;
  const session = await tx.replaySession.findUnique({ where: { id: scope.id }, include: { activeProjection: { select: { historyVersion: true } }, dataset: { select: { historyVersion: true } } } });
  if (!session || session.activeProjectionId !== scope.projectionId || session.version !== scope.version) {
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  }
  if (session.status !== "ACTIVE") throw new ReplaySessionError("SESSION_ARCHIVED", 409, copy.replaySessions.readOnly);
  if (session.pendingCorrectionId) throw new ReplaySessionError("CORRECTION_PENDING", 409, copy.replaySessions.busy);
  if (checkHistory && session.activeProjection?.historyVersion !== session.dataset.historyVersion) throw new ReplaySessionError("HISTORY_CHANGED", 409, copy.marketSync.historyChanged);
}

/** Archived charts remain editable annotations; trading writes keep their existing guard. */
export async function assertReplayDrawingWritable(tx: Prisma.TransactionClient) {
  const scope = getReplayScope();
  if (!scope) return;
  if (scope.status !== "ARCHIVED") return assertReplayWritable(tx);
  const session = await tx.replaySession.findUnique({ where: { id: scope.id } });
  if (!session || session.status !== "ARCHIVED" || session.activeProjectionId !== scope.projectionId || session.version !== scope.version) {
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  }
  if (session.pendingCorrectionId) throw new ReplaySessionError("CORRECTION_PENDING", 409, copy.replaySessions.busy);
}

/** Session metadata is shared by all rounds, including archived results. */
export async function assertSessionMetadataWritable(tx: Prisma.TransactionClient) {
  const scope = getReplayScope();
  if (!scope) throw new ReplaySessionError("SESSION_REQUIRED", 409, copy.replaySessions.required);
  const session = await tx.replaySession.findUnique({ where: { id: scope.id } });
  if (!session || session.activeProjectionId !== scope.projectionId || session.version !== scope.version) {
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  }
  if (session.pendingCorrectionId) throw new ReplaySessionError("CORRECTION_PENDING", 409, copy.replaySessions.busy);
  return scope;
}

export async function markReplayMutation(tx: Prisma.TransactionClient, currentSequence?: number) {
  const scope = getReplayScope();
  if (!scope) return;
  await tx.replaySession.update({ where: { id: scope.id }, data: { version: { increment: 1 } } });
  if (currentSequence !== undefined) await tx.replayProjection.update({
    where: { id: scope.projectionId }, data: { currentSequence },
  });
}

export function replayErrorResponse(error: unknown) {
  const busy = sqliteErrorResponse(error); if (busy) return busy;
  if (error instanceof ReplaySessionError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  console.error("Replay session request failed.", error);
  return NextResponse.json({ error: copy.replaySessions.requestFailed }, { status: 500 });
}

export function withReplaySessionRoute<P extends { id: string }>(
  handler: (request: Request, context: { params: Promise<P> }) => Promise<Response>,
  options: { write?: boolean; annotation?: boolean; allowHistoryChange?: boolean; drawing?: boolean; sessionMetadata?: boolean; diagnostics?: boolean; receipt?: boolean } = {},
) {
  return async (request: Request, context: { params: Promise<P> }) => {
    const startedAt = performance.now();
    try {
      const { id: datasetId } = await context.params;
      const url = new URL(request.url);
      const sessionId = url.searchParams.get("replaySessionId");
      const inherited = getReplayScope();
      if (!sessionId && !inherited) throw new ReplaySessionError("SESSION_REQUIRED", 409, copy.replaySessions.required);
      let scope = inherited ?? await loadReplayScope(sessionId!, datasetId);
      let requestProjectionId = scope.projectionId;
      const round = url.searchParams.get("propRound");
      const randomRound = url.searchParams.get("randomRound");
      if (randomRound !== null) {
        if (round !== null || (options.write && !options.annotation && !options.sessionMetadata)) throw new ReplaySessionError("ROUND_READONLY", 409, copy.replaySessions.readOnly);
        const selected = await loadRandomRoundScope(scope, Number(randomRound));
        requestProjectionId = selected.projectionId;
        if (!options.sessionMetadata) scope = selected;
      }
      if (round !== null) {
        if (options.write && !options.annotation && !options.drawing && !options.sessionMetadata) throw new ReplaySessionError("PROP_ROUND_READONLY", 409, copy.replaySessions.readOnly);
        const selected = await loadPropRoundScope(scope, Number(round));
        requestProjectionId = selected.projectionId;
        // Historical charts send their selected projection, but drawings and
        // metadata belong to the session. Keep the current scope for their
        // transaction guards rather than pretending the session is archived.
        if (!options.drawing && !options.sessionMetadata) scope = selected;
      }
      if (scope.datasetId !== datasetId || (sessionId && scope.id !== sessionId)) {
        throw new ReplaySessionError("SESSION_NOT_FOUND", 404, copy.replaySessions.missing);
      }
      const scopeMs = performance.now() - startedAt;
      return await runWithReplayScope(scope, async () => {
        const guardStartedAt = performance.now();
        const projected = request.headers.get("X-Replay-Projection");
        if (scope.mode === "RANDOM_TRAINING" && randomRound === null && (options.annotation || projected)
          && projected !== scope.projectionId) {
          throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
        }
        if (options.write && !options.annotation) {
          if (request.headers.get("X-Replay-Projection") !== requestProjectionId) {
            throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
          }
          let retry = false;
          if (options.receipt && scope.accountCategory === "PROP_PRACTICE") {
            const body = await request.clone().json().catch(() => null);
            if (body?.requestId) {
              const progress = await prisma.replayProgress.findFirst({ where: progressWhere(datasetId) });
              retry = progress?.lastSyncRequestId === body.requestId && !!progress?.lastSyncResponse;
            }
          }
          if (!retry) {
            if (options.drawing) await assertReplayDrawingWritable(prisma);
            else if (options.sessionMetadata) await assertSessionMetadataWritable(prisma);
            else await assertReplayWritable(prisma, !options.allowHistoryChange);
          }
        }
        const guardMs = performance.now() - guardStartedAt;
        const response = await handler(request, context);
        if (options.diagnostics) {
          const timing = [response.headers.get("Server-Timing"),
            "scope;dur=" + scopeMs.toFixed(1), "guard;dur=" + guardMs.toFixed(1),
            "request;dur=" + (performance.now() - startedAt).toFixed(1)].filter(Boolean).join(", ");
          response.headers.set("Server-Timing", timing);
        }
        return response;
      });
    } catch (error) { return replayErrorResponse(error); }
  };
}
