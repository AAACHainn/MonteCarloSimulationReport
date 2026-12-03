import { historicalReplayEndSequence } from "@/lib/market-replay/historical-playback";
import { ReplaySessionGate } from "@/components/market-replay/replay-session-entry-guard";
import Link from "next/link";
import { UserContextHeader } from "@/components/user-growth/user-context-header";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { HistoricalReplayClient } from "@/components/market-replay/historical-replay-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { resolveDisplaySession } from "@/lib/market-replay/chart-sessions";
import { serializeMarketDataset } from "@/lib/market-replay/serialize";
import { formatInterval, type DisplaySession } from "@/lib/market-replay/types";
import { listReplaySessions } from "@/lib/replay-sessions/read";
import { ReplaySessionProvider } from "@/components/market-replay/replay-session-context";
import { replayJournalLinkTarget } from "@/lib/paper-trading/journal-links";
import { withReplayJournalDisplayNumbers } from "@/lib/paper-trading/journal-numbering";
import { parseJournalDate } from "@/lib/paper-trading/journal-calendar";

export const dynamic = "force-dynamic";

export default async function HistoricalReplayPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; sessionId: string }>;
  searchParams: Promise<{ trade?: string; journalNo?: string; calendarMonth?: string; calendarRound?: string }>;
}) {
  const { id, sessionId } = await params;
  const query = await searchParams;
  const dataset = await prisma.marketDataset.findUnique({ where: { id }, include: { progress: true } });
  if (!dataset) notFound();

  const session = await prisma.replayJournalSession.findFirst({
    where: { id: sessionId, datasetId: id, entries: { some: {} } },
    select: {
      id: true,
      name: true,
      replayGeneration: true,
      archivedAt: true,
      replaySessionId: true,
    },
  });
  if (!session) notFound();
  const replaySession = (await listReplaySessions(id)).find((item) => item.id === session.replaySessionId);
  if (!replaySession) notFound();

  const requestedTarget = replayJournalLinkTarget(query);
  const requested = query.trade !== undefined || query.journalNo !== undefined;
  if (requested && !requestedTarget) notFound();
  const selectedEntry = requestedTarget ? await prisma.replayJournalEntry.findFirst({
    where: { journalSessionId: session.id, ...requestedTarget,
      projection: { OR: [{ id: replaySession.activeProjectionId }, { propRound: { isNot: null } }, { randomRound: { isNot: null } }] } },
    select: { projectionId: true },
  }) : null;
  if (requested && !selectedEntry) notFound();
  const projectionId = selectedEntry?.projectionId ?? replaySession.activeProjectionId;
  const round = await prisma.propPracticeRound.findUnique({ where: { projectionId } });
  const randomRound = await prisma.randomTrainingRound.findUnique({ where: { projectionId } });
  const [bounds, requestedEntry, firstEntry] = await Promise.all([
    prisma.replayJournalEntry.aggregate({
      where: { journalSessionId: session.id, projectionId },
      _min: { openedSequence: true },
      _max: { closedSequence: true },
    }),
    requestedTarget
      ? prisma.replayJournalEntry.findFirst({
          where: { journalSessionId: session.id, ...requestedTarget, projectionId },
          select: {
            id: true,
            accountNo: true,
            openedSequence: true,
            displayIntervalSeconds: true,
            displaySession: true,
          },
        })
      : null,
    prisma.replayJournalEntry.findFirst({
      where: { journalSessionId: session.id, projectionId },
      orderBy: { accountNo: "asc" },
      select: {
        id: true,
        accountNo: true,
        openedSequence: true,
        displayIntervalSeconds: true,
        displaySession: true,
      },
    }),
  ]);
  if (requested && !requestedEntry) notFound();
  const rawEntry = requestedEntry ?? firstEntry;
  const entry = rawEntry ? (await withReplayJournalDisplayNumbers([rawEntry], projectionId))[0] : null;
  const startSequence = bounds._min.openedSequence;
  const projection = await prisma.replayProjection.findUniqueOrThrow({ where: { id: projectionId }, select: { currentSequence: true } });
  const endSequence = historicalReplayEndSequence({ barCount: dataset.barCount, roundEnd: randomRound?.endSequence ?? round?.endSequence ?? null,
    projectionSequence: projection.currentSequence, progressSequence: randomRound ? null : replaySession.progress?.currentSequence ?? null,
    activeProjection: projectionId === replaySession.activeProjectionId });
  if (!entry || startSequence === null || endSequence < startSequence) notFound();

  const requestedDisplaySession = entry.displaySession === "RTH" ? "RTH" : "ETH";
  const displaySession: DisplaySession = resolveDisplaySession(dataset, requestedDisplaySession)
    ? requestedDisplaySession
    : "ETH";
  const historyParams = new URLSearchParams({ sessionId: replaySession.id });
  if (round) historyParams.set("propRound", String(round.number));
  if (query.calendarMonth && parseJournalDate(query.calendarMonth + "-01")) {
    historyParams.set("view", "calendar");
    historyParams.set("month", query.calendarMonth);
    if (round && query.calendarRound === "0") historyParams.set("propRound", "0");
  }
  const historyHref = `/market-replay/${id}/trade-history?${historyParams}`;
  const title = session.name || copy.paperTrading.historicalReplayTitle(session.replayGeneration);

  return <ReplaySessionGate key={`${replaySession.id}:${projectionId}`} session={replaySession}><ReplaySessionProvider session={{ ...replaySession, activeProjectionId: projectionId, propRoundNumber: round?.number, randomRoundNumber: randomRound?.number, status: "ARCHIVED" }}><div className="market-replay-page relative -my-6 left-1/2 flex h-[calc(100dvh-1rem-var(--app-notice-height,0px))] w-[calc(100vw-1rem)] max-w-none -translate-x-1/2 flex-col gap-2 overflow-hidden">
    <div className="shrink-0 space-y-2 px-4 pt-3" data-replay-workspace-header>
      <UserContextHeader session={replaySession}><Breadcrumbs items={[
        { label: copy.marketReplay.title, href: "/market-replay" },
        { label: dataset.name, href: `/market-replay/${id}` },
        { label: copy.paperTrading.journalHistory, href: historyHref },
        { label: title },
      ]} /></UserContextHeader>
      <section className="flex flex-col gap-3 border-b pb-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight text-slate-950 dark:text-foreground">{title}</h1>
            <Badge className="border-blue-200 dark:border-link/40 bg-blue-50 dark:bg-info-background text-blue-700 dark:text-link">{copy.paperTrading.historicalReplayReadOnly}</Badge>
            <Badge className="border-slate-200 dark:border-border bg-white dark:bg-card text-slate-600 dark:text-secondary-text">{session.archivedAt ? copy.paperTrading.journalArchived : copy.paperTrading.journalCurrent}</Badge>
          </div>
          <p className="mt-1 text-xs text-slate-600 dark:text-secondary-text">{copy.paperTrading.historicalReplayDescription}</p>
          <p className="mt-1 font-mono text-xs tabular-nums text-slate-500 dark:text-muted-foreground">
            {dataset.symbol} · {formatInterval(entry.displayIntervalSeconds)} · {copy.paperTrading.historicalReplayRange(startSequence, endSequence)}
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href={historyHref}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{copy.paperTrading.backToJournalHistory}</Link>
        </Button>
      </section>
    </div>
    <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-white dark:bg-card shadow-sm">
      <HistoricalReplayClient
        key={`${session.id}:${projectionId}:${endSequence}:${entry.accountNo}`}
        dataset={serializeMarketDataset(dataset)}
        session={{
          id: session.id,
          startSequence,
          endSequence,
          displayIntervalSeconds: entry.displayIntervalSeconds,
          displaySession,
        }}
        focusSequence={entry.openedSequence}
      />
    </div>
  </div></ReplaySessionProvider></ReplaySessionGate>;
}
