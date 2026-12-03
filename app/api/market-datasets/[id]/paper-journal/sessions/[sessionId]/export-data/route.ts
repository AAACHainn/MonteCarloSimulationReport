import { replayModeLabelKey } from "@/lib/replay-sessions/types";
import { withReplaySessionRoute, journalScopeWhere, entryProjectionWhere, getReplayScope } from '@/lib/replay-sessions/scope';
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { readReplayJournalFilters, compileReplayJournalFilters } from "@/lib/paper-trading/journal-filters";
import { calculateReplayJournalSummary, serializeReplayJournalEntry } from "@/lib/paper-trading/journal";
import { withReplayJournalDisplayNumbers } from "@/lib/paper-trading/journal-numbering";
import { describePdfFilters } from "@/lib/paper-trading/pdf-settings";
import { serializeMarketDataset } from "@/lib/market-replay/serialize";
import type { PdfSnapshot } from "@/lib/paper-trading/pdf-types";

async function handleGET(request: Request, context: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id, sessionId } = await context.params;
  const filters = readReplayJournalFilters(new URL(request.url).searchParams);
  const compiled = compileReplayJournalFilters(filters);
  if (compiled.error) return NextResponse.json({ error: copy.paperTrading.journalFilterInvalid }, { status: 400 });
  const records = await prisma.$transaction(async (tx) => {
    const dataset = await tx.marketDataset.findUnique({ where: { id } });
    const scope = getReplayScope();
    const projection = scope ? await tx.replayProjection.findUnique({ where: { id: scope.projectionId } }) : null;
    const session = await tx.replayJournalSession.findFirst({
      where: { id: sessionId, datasetId: id, ...journalScopeWhere() },
      include: { entries: { where: entryProjectionWhere(), include: { setupOption: { select: { name: true } }, tradeReasons: { select: { id: true, name: true }, orderBy: { name: "asc" } } }, orderBy: [{ accountNo: "asc" }, { id: "asc" }] } },
    });
    const entries = session ? await withReplayJournalDisplayNumbers(session.entries, scope?.projectionId, tx) : [];
    return { dataset, session, entries, projection, capturedAt: new Date().toISOString() };
  });
  if (!records.dataset || records.dataset.status !== "READY" || !records.session)
    return NextResponse.json({ error: copy.paperTrading.journalNotFound }, { status: 404 });
  const all = records.entries.map((e) => serializeReplayJournalEntry({ ...e, journalSession: { archivedAt: records.session!.archivedAt } }));
  const entries = all.filter(compiled.test);
  const snapshot: PdfSnapshot = {
    session: { id: records.session.id, name: getReplayScope() ? `${records.session.name} · ${copy.replaySessions[replayModeLabelKey(getReplayScope()!.mode)]} · ${copy.replaySessions.source}` : records.session.name,
      createdAt: records.session.createdAt.toISOString(), currency: records.session.currency, totalCount: all.length },
    dataset: serializeMarketDataset({ ...records.dataset, progress: null }),
    entries, summary: calculateReplayJournalSummary(entries), filters,
    filterDescription: describePdfFilters(filters, all), capturedAt: records.capturedAt, endSequence: records.projection?.currentSequence ?? records.dataset.barCount - 1,
  };
  return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
}

export const GET = withReplaySessionRoute(handleGET, { write: false, annotation: false });
