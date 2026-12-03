"use client";

import { UserEntry } from "@/components/user-growth/user-entry";
import { ArrowBigDown, ArrowBigUp, ChartBar, Waypoints } from "lucide-react";
import { ArrowSettingsDialog } from "./arrow-controls";
import { isArrowDrawing } from "@/lib/market-replay/chart-drawings";

import { UserContextHeader } from "@/components/user-growth/user-context-header";
import { eligibilityLabel } from "@/components/user-growth/ownership-context";
import { dateTimeLocalValue } from "@/lib/market-replay/start-time";
import { ReplayDateDialog } from "./replay-date-dialog";
import { ReplaySessionSwitch } from "./replay-session-switch";
import { PropAccountPanel } from "./prop-account-panel";
import { PropAccountStatusBadge } from "./prop-account-status-badge";
import { PaperAccountCreateForm } from "./paper-account-create-form";
import { ReplayCorrectionProvider } from "./replay-correction-context";
import { ReplayCorrectionDialog } from "./replay-correction-dialog";
import Link from "next/link";
import { TrainingGateConfigDialog, EntryCheckDialog } from "./training-gate-dialogs";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ReplayLayoutMenu, ReplayPaneDivider, ReplayPaneFrame, useReplayPaneLayout } from "./replay-pane-layout";
import { ReplaySecondaryPane, type PaneControl } from "./replay-secondary-pane";
import { ReplayDrawingPaneProvider } from "./replay-session-context";
import { createPaneReader } from "./use-replay-pane-bars";
import { type LayoutId, type PaneId } from "@/lib/market-replay/multi-pane-layout";
import { useReplayPanePeriods } from "./use-replay-pane-periods";
import { isValidDisplayInterval } from "@/lib/market-replay/types";
import { rangeForReplayViewport, type ReplayViewportSnapshot } from "@/lib/market-replay/chart-range";
import { hasVisibleReplayDialog, isReplayShortcutInputTarget, replayDrawingShortcutKey } from "@/lib/market-replay/keyboard-shortcuts";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Square, BookOpen, ListTree, Loader2, ChartCandlestick, PanelRight, RotateCcw, Settings2, Trash2, TrendingUp, WalletCards, X } from "lucide-react";
import { ReplayDrawingToolbar } from "./replay-drawing-toolbar";
import { ResizableTradePanel } from "./resizable-trade-panel";
import { useReplayCursorPreference } from "./use-replay-cursor-preference";
import type { ReplayCursorMode } from "@/lib/market-replay/cursor-mode";
import { ReplayChart } from "@/components/market-replay/replay-chart";
import { ReplayAutoPauseNotice } from "@/components/market-replay/replay-auto-pause-notice";
import { ChartStyleSettingsDialog } from "./chart-style-settings-dialog";
import { IndicatorSettingsDialog } from "@/components/market-replay/indicator-settings-dialog";
import { DisplaySessionControls } from "./display-session-controls";
import { DisplayIntervalControls } from "@/components/market-replay/display-interval-controls";
import { ReplayStartDialog } from "@/components/market-replay/replay-start-dialog";
import { ChartVisibilityMenu } from "@/components/market-replay/chart-visibility-menu";
import { PaperAccountStrip, PaperTradingPanel } from "@/components/market-replay/paper-trading-panel";
import { ReplayPlaybackBar } from "@/components/market-replay/replay-playback-bar";
import { RectangleSettingsDialog } from "./rectangle-controls";
import { AbcdSettingsDialog } from "./abcd-settings-dialog";
import { LineSettingsDialog } from "./line-settings-dialog";
import { AnchoredVwapIcon, AnchoredVwapSettings } from "./anchored-vwap-settings";
import { AnchoredVwapShortcutButton } from "./anchored-vwap-shortcut";
import { anchoredVwapGeometry } from "@/lib/market-replay/chart-drawings";
import { FixedVolumeProfileSettings } from "./volume-profile-style-fields";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cloneChartDisplay } from "@/lib/market-replay/chart-display";
import { copy } from "@/lib/i18n";
import { formatMoney, formatNumber } from "@/lib/format";
import { funds } from "@/lib/prop-practice/rules";
import { Type as TextIcon } from "lucide-react";
import { TextSettingsDialog } from "./text-settings-dialog";
import { runDrawingWrite } from "@/lib/market-replay/drawing-write-queue";
import { deleteTextDrawing, persistTextDrawing } from "@/lib/market-replay/text-persistence";
import { drawingObjectName, drawingObjectColor, drawingSettingsLabel, drawingDeleteLabel } from "@/lib/market-replay/drawing-presentation";
import { UTC_OFFSET_OPTIONS, formatUtcOffset } from "@/lib/market-replay/display-timezone";
import { formatInterval } from "@/lib/market-replay/types";
import { DRAWING_TYPE_FIB_RETRACEMENT, DRAWING_TYPE_TREND_LINE, DRAWING_TYPE_RECTANGLE, DRAWING_TYPE_TEXT, type FibonacciRetracementStyle, type TrendLineStyle } from "@/lib/market-replay/chart-drawings";
import { cloneFibonacciStyle, formatDatasetTime } from "./replay-client-shared";
import type { JournalFocus } from "./replay-client-shared";
import type { MarketDatasetSummary } from "@/lib/market-replay/types";
import { useReplayCore } from "./use-replay-core";
import { useReplayDrawingWindow } from "./use-replay-drawing-window";
import { useReplayEngine } from "./use-replay-engine";
import { useReplayActions } from "./use-replay-actions";
import { useDrawingStyleShortcuts } from "./use-drawing-style-shortcuts";
import { useDrawingCommands } from "./use-drawing-commands";

export function MarketReplayClient({ dataset: initialDataset, initialJournalFocus = null }: { dataset: MarketDatasetSummary; initialJournalFocus?: JournalFocus | null }) {
  const [cursorMode, setCursorMode] = useReplayCursorPreference();
  const [tradePanelOpen, setTradePanelOpen] = useState(false);
  const [viewportResetRevision, setViewportResetRevision] = useState(0);
  const core = useReplayCore({ dataset: initialDataset, initialJournalFocus });
  const drawingWindow = useReplayDrawingWindow(core);
  const engine = useReplayEngine(core, drawingWindow);
  const {
    fetch, replaySession, dateDialogOpen, setDateDialogOpen, dateDialogOpening, dateDialogMinimum,
    dateForwarding, forwardProgress, cancelForwardRef, correctionTarget, setCorrectionTarget, correctionPending,
    setCorrectionPending, dataset, retrying, webFullscreen, setWebFullscreen,
    bars, chartDataRevision, chartDisplay, chartViewportRef, chartWindowDetachedRef, warmupBars, currentSourceBar, isLoading, loadError,
    setLoadError, replay, autoPauseEvent, restorePlayback, dismissAutoPause, wantsPlayback,
    startPickerRef, startValue, setStartValue, startDialogOpen, startDialogValue, setStartDialogValue,
    startDialogBusy, confirmationSuspensionRef, startError, confirmAction, setConfirmAction, settingsDialog,
    setSettingsDialog, chartStyleDraft, setChartStyleDraft, emaError, abrError, barCountError,
    repairInterval, setRepairInterval, paperSnapshot, tradeAnnotations, tradeAnnotationsTruncated, paperBusy,
    paperError, growthNotice, growthNoticeKey, journalReview, chartFocusSequence, setChartFocusSequence, reviewReturning, draftActive,
    setDraftActive, gateDialogOpen, setGateDialogOpen, gateBusy, gateError, checkingOrder,
    entryCheckDraft, setEntryCheckDraft, measurementArmed, setMeasurementArmed,
    drawingTool, setDrawingTool, drawings, setDrawings, clearingDrawings, drawingError, setDrawingError,
    selectedDrawingId, setSelectedDrawingId, drawingObjectsOpen, setDrawingObjectsOpen, rectangleStyleId, setRectangleStyleId,
    styleDrawingId, setStyleDrawingId, styleDraft, setStyleDraft, pendingDrawingIds, chartStyle,
    setChartStyle, emaEnabled, setEmaEnabled, emaIndicators, setEmaIndicators, abrEnabled,
    setAbrEnabled, abrLength, gridVisible, setGridVisible, volumeVisible, setVolumeVisible, volumeProfile,
    candleCountdownEnabled, setCandleCountdownEnabled, barCountConfig, setBarCountConfig, chartVisibility, defaultRectangleStyle,
    setDefaultRectangleStyle, rectangleTemplates, setRectangleTemplates, arrowStyleId, setArrowStyleId, arrowPreferences, setArrowPreferences, setDefaultTextStyle, textTemplates, setTextTemplates,
    defaultTrendLineStyle, setDefaultTrendLineStyle, trendLineTemplates, setTrendLineTemplates, defaultFibonacciStyle, setDefaultFibonacciStyle,
    fibonacciTemplates, setFibonacciTemplates, abcdPreferences, setAbcdPreferences, anchoredVwap, displayUtcOffsetMinutes, setDisplayUtcOffsetMinutes, textDrawing, drawingWriteScope,
    drawingsLive, visibleBarCountConfig, chartMarketSession, barCountRthSession,
  } = core;
  const {
    armDrawing, changeChartVisibility, createDrawing, updateDrawing,
    deleteDrawing, clearDrawings, openDrawingStyle, visibleDrawings, handleVisibleSequenceRange, publishAiChartWindow,
  } = drawingWindow;
  const {
    beginReplay, returnToLiveWindow, togglePlayback, revealNextBar, enterJournalReview,
  } = engine;
  const layout = useReplayPaneLayout(Boolean(journalReview));
  const { activePane } = layout;
  const [chartControls, setChartControls] = useState<HTMLDivElement | null>(null);
  const [secondaryToolbar, setSecondaryToolbar] = useState<HTMLDivElement | null>(null);
  const paneControllers = useRef(new Map<PaneId, PaneControl>());
  const registerPane = useCallback((pane: PaneId, control: PaneControl | null) => {
    if (control) paneControllers.current.set(pane, control);
    else paneControllers.current.delete(pane);
  }, []);
  const paneReader = useMemo(() => createPaneReader(fetch), [fetch]);
  const primaryPeriod = replay?.displayIntervalSeconds ?? dataset.sourceIntervalSeconds ?? 60;
  const { periods, setPeriod, mounted } = useReplayPanePeriods("market-replay-pane-periods-v1:" + dataset.id,
    dataset.sourceIntervalSeconds, primaryPeriod, layout.panes, Boolean(replay));

  const mainViewport = useRef<ReplayViewportSnapshot | null>(null);
  const primaryVisible = layout.measured && layout.panes.has(1);
  useEffect(() => {
    const last = bars.at(-1);
    if (primaryVisible || !last) return;
    const snapshot = mainViewport.current;
    const viewport = snapshot && rangeForReplayViewport(snapshot.mode === "following"
      ? { ...snapshot, anchor: { timestamp: last.timestamp, sourceSequence: last.lastSequence } } : snapshot, bars, primaryPeriod);
    const from = viewport ? Math.max(0, Math.floor(viewport.from)) : Math.max(0, bars.length - 200);
    const to = viewport ? Math.min(bars.length - 1, Math.max(from, Math.ceil(viewport.to))) : bars.length - 1;
    if (bars[from] && bars[to]) publishAiChartWindow(bars[from].firstSequence, bars[to].lastSequence);
  }, [bars, primaryPeriod, primaryVisible, publishAiChartWindow]);
  const beforeMaximize = useRef<ReplayViewportSnapshot | null>(null);
  const [mainChartRevision, setMainChartRevision] = useState(0);
  const layoutTransition = useRef(false);
  const [layoutBusy, setLayoutBusy] = useState(false);
  const drawingToolShortcutBlocked = Boolean(settingsDialog || gateDialogOpen || checkingOrder || startDialogOpen || confirmAction || layoutBusy);
  const mainDrawingToolShortcutBlocked = Boolean(styleDrawingId || rectangleStyleId || textDrawing.editor);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tool = replayDrawingShortcutKey(event);
      if (!tool || drawingToolShortcutBlocked || isReplayShortcutInputTarget(event.target) || hasVisibleReplayDialog()) return;
      event.preventDefault();
      if (event.repeat) return;
      if (activePane === 1) {
        if (!mainDrawingToolShortcutBlocked) void armDrawing(tool);
      } else {
        void paneControllers.current.get(activePane)?.armDrawing(tool);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePane, armDrawing, drawingToolShortcutBlocked, mainDrawingToolShortcutBlocked]);
  const drawingCommandsDisabled = !chartVisibility.drawings || clearingDrawings || pendingDrawingIds.size > 0 || isLoading || correctionPending
      || measurementArmed || draftActive || Boolean(textDrawing.editor) || Boolean(settingsDialog) || Boolean(checkingOrder)
      || gateDialogOpen || startDialogOpen || Boolean(confirmAction) || Boolean(drawingTool) || Boolean(rectangleStyleId) || Boolean(styleDrawingId) || Boolean(arrowStyleId);
  const drawingCommands = useDrawingCommands({ datasetId: dataset.id, scope: drawingWriteScope, fetch, drawings, selectedDrawingId,
    setDrawings: next => { const resolved = typeof next === "function" ? next(drawingsLive.current) : next; drawingsLive.current = resolved; setDrawings(resolved); },
    select: setSelectedDrawingId, disabled: drawingCommandsDisabled, editor: textDrawing.editor, chartApi: textDrawing.apiRef,
    active: activePane === 1,
    displayKey: `${chartDisplay?.displayIntervalSeconds ?? replay?.displayIntervalSeconds}:${chartDisplay?.displaySession ?? replay?.displaySession}`,
    onNudgeError: setDrawingError });
  const {
    changeSpeed, changeDisplayInterval, changeChartSession, setEmaLength, updateAbrLength, updateBarCountInterval,
    updateBarCountRecentTradingDays, addEma, requestConfirmation, openStartDialog, closeStartDialog, applyNewReplayStart,
    applyConfirmedAction, confirmationBusy, openCorrectionTarget, openDateDialog, locateReplayDate, prepareSessionSwitch, createPaperAccount,
    chooseRandomDay, choosingRandomDay, randomDayError, dateDialogMaximum,
    onChartDraftChange, submitPaperOrder, cancelEntryCheck, confirmEntryCheck, saveGateConfig, currentGate,
    gateButton, gateNoticeBlock, updatePaperOrder, cancelPaperOrder, cancelPaperScope, closePaperPosition, createPartialExit, attachPositionProtection, prepareProtectiveEdit,
    currentBar, revealedCount, replayCount, statusText,
  } = useReplayActions(core, drawingWindow, engine, flushPaneEdits);
  const tradingBusy = paperBusy || choosingRandomDay || correctionPending || dateForwarding;
  useDrawingStyleShortcuts({ drawings: visibleDrawings, selectedDrawingId, drawingTool, scope: drawingWriteScope, active: activePane === 1,
    disabled: drawingCommandsDisabled || drawingCommands.pasteUnconfirmed || drawingCommands.pending,
    templates: { TREND_LINE: trendLineTemplates, FIB_RETRACEMENT: fibonacciTemplates, RECTANGLE: rectangleTemplates,
      TEXT: textTemplates, AB_CD: abcdPreferences.templates, ANCHORED_VWAP: anchoredVwap.preferences.templates, ARROW_UP: arrowPreferences.ARROW_UP.templates, ARROW_DOWN: arrowPreferences.ARROW_DOWN.templates },
    apply: (id, style, action) => updateDrawing(id, { style }, action),
  });
  async function flushPaneEdits() {
    if (!await drawingCommands.flushNudges()) return false;
    for (const pane of paneControllers.current.values()) if (!await pane.prepare()) return false;
    return true;
  }

  async function changeWorkspace(action: () => void | Promise<void>, allowJournalReview = false) {
    if (layoutTransition.current || draftActive || correctionPending || checkingOrder || (journalReview && !allowJournalReview)
      || pendingDrawingIds.size || clearingDrawings || drawingCommands.pasteUnconfirmed
      || drawingCommands.pending && !drawingCommands.nudging) return;
    layoutTransition.current = true;
    setLayoutBusy(true);
    try {
      if (!await core.finishText() || !await flushPaneEdits()) return;
      const viewport = chartViewportRef.current?.capture(core.latestReplayRef.current?.currentSequence ?? 0, !chartWindowDetachedRef.current);
      if (viewport) mainViewport.current = viewport;
      setDrawingTool(null);
      setMeasurementArmed(false);
      await action();
    } finally {
      layoutTransition.current = false;
      setLayoutBusy(false);
    }
  }

  function selectLayout(template: LayoutId) {
    return changeWorkspace(() => layout.select(template));
  }

  function togglePane(pane: PaneId) {
    void changeWorkspace(() => {
      if (layout.maximized === pane) {
        mainViewport.current = beforeMaximize.current;
        setMainChartRevision(value => value + 1);
        for (const controller of paneControllers.current.values()) controller.restore();
      } else {
        beforeMaximize.current = mainViewport.current;
        for (const controller of paneControllers.current.values()) controller.capture();
      }
      layout.toggleMaximize(pane);
    });
  }

  async function changeActivePeriod(seconds: number) {
    if (activePane === 1) return changeDisplayInterval(seconds);
    if (!dataset.sourceIntervalSeconds || !isValidDisplayInterval(dataset.sourceIntervalSeconds, seconds)) return false;
    if (!await paneControllers.current.get(activePane)?.prepare()) return false;
    setPeriod(activePane, seconds);
    return true;
  }

  async function selectCursor(mode: ReplayCursorMode) {
    if (!await textDrawing.beforeExit()) return;
    setDrawingTool(null);
    setMeasurementArmed(false);
    setSelectedDrawingId(null);
    setCursorMode(mode);
  }
  function wrapWorkspace(content: ReactNode) {
    return <div className="flex h-full min-h-0 flex-col gap-2">
      <header className={webFullscreen ? "hidden" : "shrink-0 rounded-lg border bg-white dark:bg-card px-4 py-3 shadow-sm"} data-replay-workspace-header>
        <UserContextHeader className="items-center" session={replaySession ?? undefined} growthNotice={growthNotice} growthNoticeKey={growthNoticeKey}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-2">
            <div className="min-w-0">
              <Breadcrumbs className="text-xs" items={[{ label: copy.marketReplay.title, href: "/market-replay" }, { label: dataset.name }]} />
              <div className="mt-1 flex min-w-0 items-center gap-3">
                <h1 className="shrink-0 text-xl font-semibold tracking-tight text-slate-950 dark:text-foreground">{dataset.symbol}</h1>
                <p className="min-w-0 truncate border-l border-slate-200 dark:border-border pl-3 text-xs text-slate-500 dark:text-muted-foreground">{copy.marketReplay.sourcePeriod} {dataset.sourceIntervalSeconds !== null ? formatInterval(dataset.sourceIntervalSeconds) : copy.common.dash} · {dataset.timezone}</p>
              </div>
            </div>
            <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
              <ReplaySessionSwitch beforeSwitch={prepareSessionSwitch} disabled={isLoading || Boolean(loadError) || !replay || Boolean(checkingOrder)} />
              {gateButton}
            </div>
          </div>
        </UserContextHeader>
      </header>
      {!webFullscreen ? gateNoticeBlock : null}
      {gateDialogOpen ? <TrainingGateConfigDialog gate={currentGate} busy={gateBusy} error={gateError} onClose={() => setGateDialogOpen(false)} onSave={saveGateConfig} /> : null}
      {checkingOrder ? <EntryCheckDialog order={checkingOrder.order} mode={currentGate.activeMode ?? "CHECKLIST"} displayIntervalSeconds={replay?.displayIntervalSeconds ?? dataset.sourceIntervalSeconds ?? 60}
        approval={entryCheckDraft?.draftId === checkingOrder.draftId ? entryCheckDraft.approval : null}
        onApprovalChange={(approval) => setEntryCheckDraft((current) => current?.draftId === checkingOrder.draftId ? { ...current, approval } : current)}
        planDraft={entryCheckDraft?.draftId === checkingOrder.draftId ? entryCheckDraft.planDraft ?? { context: null, plan: "" } : { context: null, plan: "" }}
        onPlanDraftChange={(planDraft) => setEntryCheckDraft((current) => current?.draftId === checkingOrder.draftId ? { ...current, planDraft } : current)}
        busy={paperBusy} error={paperError} onClose={cancelEntryCheck} onConfirm={confirmEntryCheck} /> : null}
      {content}
    </div>;
  }

  if (!dataset.sourceIntervalSeconds) return wrapWorkspace(
    <Card className="max-w-xl"><CardHeader><CardTitle>{copy.marketReplay.repairMetadata}</CardTitle><CardDescription>{copy.marketReplay.repairMetadataDescription}</CardDescription></CardHeader>
      <CardContent className="space-y-3"><Label htmlFor="repair-source-interval">{copy.marketReplay.sourceInterval}</Label><Input id="repair-source-interval" type="number" min="1" max="86400" value={repairInterval} onChange={(event) => setRepairInterval(event.target.value)} />
        <Button type="button" onClick={async () => {
          const response = await fetch(`/api/market-datasets/${dataset.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceIntervalSeconds: Number(repairInterval), sessionMode: "TWENTY_FOUR_SEVEN", sessionOpenMinute: null, sessionCloseMinute: null, tradingWeekdays: [1,2,3,4,5,6,7] }) });
          const data = await response.json().catch(() => null); if (!response.ok) setLoadError(data?.error ?? copy.marketReplay.loadError); else window.location.reload();
        }}>{copy.marketReplay.saveMetadata}</Button>{loadError ? <p className="text-sm text-red-600 dark:text-negative">{loadError}</p> : null}</CardContent></Card>
  );

  if (isLoading) return wrapWorkspace(
    <div className="space-y-3" aria-busy="true" aria-label={copy.marketReplay.loading}>
      <div className="flex h-12 items-center justify-between rounded-lg border bg-white dark:bg-card px-4">
        <div className="h-4 w-40 animate-pulse rounded bg-slate-200 dark:bg-hover" />
        <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-secondary-text"><Loader2 className="h-4 w-4 animate-spin" />{copy.marketReplay.loading}</div>
      </div>
      <div className="h-[min(68vh,44rem)] animate-pulse rounded-lg border bg-slate-100 dark:bg-muted" />
      <div className="h-14 animate-pulse rounded-lg border bg-slate-50 dark:bg-muted" />
    </div>
  );
  if (loadError) return wrapWorkspace(<Alert className="border-red-200 dark:border-negative/40 bg-red-50 dark:bg-negative-background"><AlertTitle>{copy.marketReplay.loadError}</AlertTitle><AlertDescription>{loadError}</AlertDescription></Alert>);

  if (!replay) {
    return wrapWorkspace(
      <Card className="max-w-xl">
        <CardHeader>
          <p className="font-mono text-xs uppercase tracking-wide text-blue-700 dark:text-link">{copy.marketReplay.setupEyebrow}</p>
          <CardTitle>{copy.marketReplay.setupTitle}</CardTitle>
          <CardDescription>{copy.marketReplay.setupDescription}</CardDescription>
        </CardHeader>
        <CardContent>
          <form noValidate onSubmit={beginReplay} className="space-y-4">
            <div className="space-y-2">
              <DateTimePicker ref={startPickerRef}
                minimum={dateTimeLocalValue(dataset.startTime, dataset.timezone)}
                maximum={dateTimeLocalValue(dataset.endTime, dataset.timezone)}
                value={startValue} onChange={setStartValue} />
              <p className="text-xs text-slate-500 dark:text-muted-foreground">{dataset.timezone} · {formatDatasetTime(dataset.startTime, dataset.timezone)} – {formatDatasetTime(dataset.endTime, dataset.timezone)}</p>
            </div>
            {startError ? <p className="text-sm text-red-600 dark:text-negative">{startError}</p> : null}
            <Button type="submit"><Settings2 className="h-4 w-4" />{copy.marketReplay.begin}</Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  const restartWalletHint = replaySession?.mode === "TRAINING" && replaySession.userId && paperSnapshot ? (paperSnapshot.propAccount ? copy.userWallet.resetCost(formatNumber(paperSnapshot.propAccount.snapshot.rules.purchaseCost ?? 0)) : copy.userWallet.restartStandard) : "";
  return (
    <ReplayCorrectionProvider pending={correctionPending} onDeleteCycle={(entry) => { if (entry.cycleKey) openCorrectionTarget({ type: "DELETE_CYCLE", cycleKey: entry.cycleKey, no: entry.no }); }}>
    {wrapWorkspace(<>
      <div
        data-web-fullscreen={webFullscreen}
        aria-label={dataset.name}
        className={webFullscreen
          ? "fixed inset-0 z-40 flex h-dvh min-h-0 flex-col overflow-hidden bg-white dark:bg-card"
          : "flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-white dark:bg-card shadow-sm"}
      >
        {webFullscreen ? gateNoticeBlock : null}
        {paperSnapshot?.propAccount?.state.result === "FAILED" ? <Alert role="alert" className="flex shrink-0 items-center justify-between gap-3 rounded-none border-x-0 border-t-0 border-amber-200 dark:border-warning/40 bg-amber-50 dark:bg-warning-background py-2 text-amber-800 dark:text-warning"><AlertDescription>{copy.propPractice.roundFailed}</AlertDescription><Button size="sm" variant="outline" onClick={() => setSettingsDialog("paper")}>{copy.propPractice.reset}</Button></Alert> : null}
        {replaySession?.mode === "LIVE_REPLAY" ? <ReplayCorrectionDialog target={correctionTarget} displayUtcOffsetMinutes={displayUtcOffsetMinutes} beforeCreate={prepareSessionSwitch} onClose={() => setCorrectionTarget(null)} onPendingChange={setCorrectionPending} /> : null}
        <div className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [&>*]:shrink-0">
          <DisplayIntervalControls
            value={periods[activePane - 1]}
            sourceIntervalSeconds={dataset.sourceIntervalSeconds}
            disabled={choosingRandomDay || Boolean(journalReview) || correctionPending}
            onChange={changeActivePeriod}
          />
          <DisplaySessionControls value={replay.displaySession} available={dataset.availableDisplaySessions}
            disabled={choosingRandomDay || Boolean(journalReview) || correctionPending} onChange={changeChartSession} />
          <Label htmlFor="display-timezone" className="whitespace-nowrap text-xs text-slate-500 dark:text-muted-foreground">{copy.marketReplay.displayTimezone}</Label>
          <Select value={String(displayUtcOffsetMinutes)} onValueChange={(value) => setDisplayUtcOffsetMinutes(Number(value))}>
            <SelectTrigger id="display-timezone" className="h-8 w-28" title={copy.marketReplay.displayTimezoneHint}><SelectValue /></SelectTrigger>
            <SelectContent
              position="popper"
              sideOffset={4}
              align="end"
              collisionPadding={8}
              className="max-h-72 w-40"
            >
              {UTC_OFFSET_OPTIONS.map((offset) => <SelectItem key={offset} value={String(offset)}>{formatUtcOffset(offset)}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="mx-1 h-5 w-px bg-slate-200 dark:bg-hover" />
          <div className="contents" ref={setChartControls} />
          {activePane === 1 ? <>
          <ChartVisibilityMenu value={chartVisibility} onChange={changeChartVisibility} includeOrderLines />
          <Button
            type="button"
            variant={settingsDialog === "candlesticks" ? "secondary" : "ghost"}
            size="sm"
            className="h-8"
            aria-label={copy.marketReplay.chartStyle}
            onClick={() => {
              setChartStyleDraft(cloneChartDisplay(chartStyle));
              setSettingsDialog("candlesticks");
            }}
          >
            <ChartCandlestick className="h-4 w-4" />
            <span className="hidden xl:inline">{copy.marketReplay.chartStyle}</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => setSettingsDialog("indicators")}><Settings2 className="h-4 w-4" />{copy.marketReplay.indicators}</Button>
          </> : null}
          <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => setSettingsDialog("paper")}><WalletCards className="h-4 w-4" />{copy.marketReplay.accountSettings}</Button>
          <Button asChild type="button" variant="ghost" size="sm" className="h-8"><Link href={`/market-replay/${dataset.id}/trade-history?sessionId=${encodeURIComponent(replaySession?.id ?? "")}`}><BookOpen className="h-4 w-4" />{copy.paperTrading.openJournalHistory}</Link></Button>
          {paperSnapshot ? <div className="flex shrink-0 items-center gap-2 whitespace-nowrap px-2"><span className="text-xs tabular-nums text-slate-500 dark:text-muted-foreground">{copy.propPractice.balance} <strong className="font-medium text-slate-800 dark:text-foreground">{formatMoney(paperSnapshot.propAccount ? funds(paperSnapshot.propAccount.state).balance : paperSnapshot.stats.balance, paperSnapshot.session.currency)}</strong></span>{paperSnapshot.propAccount ? <PropAccountStatusBadge runtime={paperSnapshot.propAccount} /> : null}</div> : null}
          </div>
          <ReplayLayoutMenu template={layout.template} disabled={Boolean(journalReview) || layoutBusy || draftActive || correctionPending}
            onSelect={selectLayout} onReset={layout.resetRatios} />
          <div className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
          {replaySession?.mode === "RANDOM_TRAINING" ? replaySession.randomRound && <span className="shrink-0 text-xs tabular-nums text-secondary-text">{copy.replaySessions.randomRoundDay(replaySession.randomRound.number, replaySession.randomRound.tradingDay)}</span> : <div className="flex shrink-0 items-center gap-1">
            <Button type="button" variant="ghost" size="sm" className="h-8" aria-label={copy.marketReplay.reset} disabled={draftActive} title={draftActive ? copy.paperTrading.draftLockedReplay : undefined} onClick={() => requestConfirmation("reset")}><RotateCcw className="h-4 w-4" aria-hidden="true" /><span className="hidden xl:inline">{copy.marketReplay.reset}</span></Button>
            <Button type="button" variant="ghost" size="sm" className="h-8" disabled={draftActive} title={draftActive ? copy.paperTrading.draftLockedReplay : undefined} onClick={openStartDialog}><span className="hidden xl:inline">{copy.marketReplay.chooseNewStart}</span><span className="xl:hidden">{copy.marketReplay.startAt}</span></Button>
          </div>}
          <div className="mx-1 h-5 w-px shrink-0 bg-slate-200 dark:bg-hover" aria-hidden="true" />
          {webFullscreen && <UserEntry compact session={replaySession ?? undefined} />}
          <Button type="button" variant="ghost" size="sm" className={tradePanelOpen ? "h-8 shrink-0 bg-blue-50 dark:bg-info-background text-blue-700 dark:text-link hover:bg-blue-100 dark:hover:bg-info-background hover:text-blue-700 dark:hover:text-link" : "h-8 shrink-0"} aria-expanded={tradePanelOpen} disabled={Boolean(checkingOrder)}
            aria-controls={tradePanelOpen ? "replay-trade-panel" : undefined} onClick={() => setTradePanelOpen(current => !current)}>
            <PanelRight className="h-4 w-4" aria-hidden="true" />{copy.paperTrading.panelTitle}
          </Button>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="contents" ref={setSecondaryToolbar} />
          {activePane === 1 ? <ReplayDrawingToolbar cursorMode={cursorMode} onCursorChange={mode => { if (!drawingCommands.pending && !drawingCommands.pasteUnconfirmed) void selectCursor(mode); }} drawingTool={drawingTool} onArmDrawing={tool => void armDrawing(tool)}
            drawingDisabled={drawingCommands.pending || drawingCommands.pasteUnconfirmed} history={drawingCommands} measurementArmed={measurementArmed} onToggleMeasurement={() => { if (!drawingCommands.pending && !drawingCommands.pasteUnconfirmed) setMeasurementArmed(current => !current); }}
            drawingObjectsOpen={drawingObjectsOpen} onToggleDrawingObjects={() => setDrawingObjectsOpen(current => !current)}
            webFullscreen={webFullscreen} onToggleWebFullscreen={() => setWebFullscreen(current => !current)} /> : null}
        <div ref={layout.setHost} className="relative min-h-0 min-w-0 flex-1" data-replay-pane-workspace>
          {autoPauseEvent ? (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-[60]">
              <ReplayAutoPauseNotice event={autoPauseEvent} onDismiss={dismissAutoPause} />
            </div>
          ) : null}
          {primaryVisible ? <ReplayPaneFrame pane={1} rect={layout.panes.get(1)!} active={activePane === 1}
            title={dataset.symbol + " · " + formatInterval(primaryPeriod)} showHeader={layout.panes.size > 1 || layout.maximized === 1}
            maximized={layout.maximized === 1} canMaximize={!layoutBusy && !journalReview && (layout.panes.size > 1 || layout.maximized === 1)}
            onActivate={() => layout.setActive(1)} onMaximize={() => togglePane(1)}>
          <ReplayChart key={mainChartRevision}
            onToggleMaximize={!layoutBusy && !journalReview && (layout.panes.size > 1 || layout.maximized === 1) ? () => togglePane(1) : undefined}
            shortcutsActive={activePane === 1} compact={layout.panes.size > 1 || Boolean(layout.maximized)}
            cursorMode={cursorMode}
            datasetId={dataset.id}
            dataRevision={chartDataRevision}
            priceTickSize={dataset.priceTickSize}
            bars={bars}
            warmupBars={warmupBars}
            displayUtcOffsetMinutes={displayUtcOffsetMinutes}
            displayIntervalSeconds={chartDisplay?.displayIntervalSeconds ?? replay.displayIntervalSeconds}
            viewportApiRef={chartViewportRef}
            viewportSnapshot={chartDisplay?.viewport}
            initialViewportSnapshot={mainViewport.current}
            currentSourceSequence={replay.currentSequence}
            liveWindow={!chartWindowDetachedRef.current}
            viewportResetRevision={viewportResetRevision}
            onResetChartView={() => {
              if (!chartWindowDetachedRef.current && !journalReview) return false;
              void returnToLiveWindow().then(applied => {
                if (applied) setViewportResetRevision(revision => revision + 1);
              });
              return true;
            }}
            sourceIntervalSeconds={dataset.sourceIntervalSeconds}
            candleCountdownEnabled={chartVisibility.indicators && candleCountdownEnabled}
            playbackActive={replay.status === "playing"}
            currentSourceTimestamp={currentBar?.timestamp ?? null}
            measurementArmed={measurementArmed}
            candlestickStyle={(chartStyleDraft ?? chartStyle).candlestickStyle}
            chartDisplay={chartStyleDraft ?? chartStyle}
            onMeasurementArmedChange={setMeasurementArmed}
            drawingTool={drawingTool}
            onDrawingToolChange={setDrawingTool}
            onPlaceText={textDrawing.place} drawingApiRef={textDrawing.apiRef}
            onArmAvwap={() => { if (!drawingToolShortcutBlocked && !mainDrawingToolShortcutBlocked) void armDrawing("ANCHORED_VWAP"); }}
            onPlaceAvwap={bar => void createDrawing("ANCHORED_VWAP", anchoredVwapGeometry(bar))}
            onPlaceArrow={(type, anchor) => void createDrawing(type, { anchor })}
            onCreateAbcd={geometry => void createDrawing("AB_CD", geometry)}
            abcdDraftStyle={abcdPreferences.defaultStyle}
            trendLineDraftStyle={defaultTrendLineStyle}
            fibonacciDraftStyle={defaultFibonacciStyle}
            rectangleDraftStyle={defaultRectangleStyle}
            drawings={visibleDrawings}
            drawingNudgePreviews={drawingCommands.nudgePreviews}
            drawingEditingLocked={drawingCommands.nudging}
            selectedDrawingId={selectedDrawingId}
            onSelectedDrawingIdChange={setSelectedDrawingId}
            onCreateDrawing={(type, geometry) => void createDrawing(type, geometry)}
            onUpdateDrawing={(id, geometry) => void updateDrawing(id, { geometry })}
            onDeleteDrawing={(id) => void deleteDrawing(id)}
            onOpenDrawingStyle={openDrawingStyle}
            emaEnabled={chartVisibility.indicators && emaEnabled}
            emaIndicators={emaIndicators}
            abrEnabled={chartVisibility.indicators && abrEnabled}
            abrLength={abrLength}
            volumeVisible={chartVisibility.indicators && volumeVisible}
            volumeProfile={chartVisibility.indicators ? volumeProfile.value : undefined}
            volumeProfileVersion={dataset.dataVersion}
            gridVisible={gridVisible}
            onToggleGrid={() => setGridVisible((current) => !current)}
            displaySession={chartDisplay?.displaySession ?? replay.displaySession}
            barCountSession={chartMarketSession}
            barCountRthSession={barCountRthSession}
            barCountConfig={visibleBarCountConfig}
            paperSnapshot={journalReview ? null : paperSnapshot}
            protectiveSourceBar={currentSourceBar}
            orderLinesVisible={chartVisibility.orderLines}
            tradeAnnotations={tradeAnnotations}
            tradeAnnotationsTruncated={tradeAnnotationsTruncated}
            tradeAnnotationsVisible={chartVisibility.tradeAnnotations}
            focusSequence={chartFocusSequence}
            onFocusApplied={() => setChartFocusSequence(null)}
            paperBusy={tradingBusy}
            paperError={paperError}
            onSubmitOrder={submitPaperOrder}
            onOrderPriceChange={updatePaperOrder}
            onCancelOrder={cancelPaperOrder}
            onClosePosition={closePaperPosition}
            onCreatePartialExit={createPartialExit}
            onAttachPositionProtection={attachPositionProtection}
            onPrepareProtectiveEdit={prepareProtectiveEdit}
            onDraftActiveChange={setDraftActive}
            onDraftIdentityChange={onChartDraftChange}
            entryCheckOpen={Boolean(checkingOrder)}
            onOpenPaperAccount={() => setSettingsDialog("paper")}
            onVisibleSequenceRangeChange={range => {
              mainViewport.current = chartViewportRef.current?.capture(replay.currentSequence, !chartWindowDetachedRef.current) ?? mainViewport.current;
              handleVisibleSequenceRange(range);
            }}
            rewindRange={{ minSequence: replay.startSequence - 1, maxSequence: replay.currentSequence }}
            onRewindToBar={replaySession?.mode === "LIVE_REPLAY" && !replaySession.legacy && !journalReview
              ? (target) => openCorrectionTarget({ type: "REWIND", sequence: target.sequence, chartTimestamp: target.timestamp }) : undefined}
          />
          {journalReview ? <div className="absolute left-1/2 top-3 z-50 flex -translate-x-1/2 items-center gap-3 rounded-md border border-violet-200 dark:border-link/40 bg-white/95 dark:bg-card/95 px-3 py-2 text-sm text-violet-800 dark:text-link shadow-lg backdrop-blur"><span className="font-medium">{journalReview.no > 0 ? copy.paperTrading.journalReviewing(journalReview.no) : copy.replaySessions.viewingPast}</span><Button type="button" variant="outline" size="sm" className="h-7" onClick={() => void returnToLiveWindow()}>{copy.paperTrading.returnToLive}</Button></div> : null}
          {drawingError ? (
            <div className="pointer-events-none absolute left-3 top-3 z-40 max-w-sm rounded-md border border-red-200 dark:border-negative/40 bg-red-50/95 dark:bg-negative-background/95 px-3 py-2 text-xs text-red-700 dark:text-negative shadow-sm">
              {drawingError}
            </div>
          ) : null}
          {activePane === 1 && drawingObjectsOpen ? (
            <aside className="absolute right-3 top-3 z-50 flex max-h-[calc(100%-1.5rem)] w-72 flex-col overflow-hidden rounded-lg border border-slate-200 dark:border-border bg-white/95 dark:bg-card/95 shadow-xl backdrop-blur">
              <header className="flex items-center gap-2 border-b px-3 py-2.5">
                <ListTree className="h-4 w-4 text-slate-500 dark:text-muted-foreground" />
                <h3 className="text-sm font-semibold text-slate-950 dark:text-foreground">{copy.marketReplay.drawingObjects}</h3>
                <AnchoredVwapShortcutButton />
                <Button type="button" variant="ghost" size="sm" disabled={clearingDrawings || drawingCommands.nudging || Boolean(pendingDrawingIds.size) || !drawings.length}
                  data-text-delete="all" aria-label={copy.marketReplay.clearDrawings} className="ml-auto text-red-600 dark:text-negative hover:bg-red-50 dark:hover:bg-negative-background hover:text-red-700 dark:hover:text-negative"
                  onClick={() => void clearDrawings()}>{copy.marketReplay.clearDrawingsShort}</Button>
                <button
                  type="button"
                  className="rounded p-1 text-slate-400 dark:text-muted-foreground hover:bg-slate-100 dark:hover:bg-hover hover:text-slate-700 dark:hover:text-secondary-text"
                  aria-label={copy.marketReplay.closeDrawingObjects}
                  onClick={() => setDrawingObjectsOpen(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {drawings.length ? drawings.map((drawing, index) => {
                  const pending = clearingDrawings || drawingCommands.nudging || pendingDrawingIds.has(drawing.id);
                  const selected = selectedDrawingId === drawing.id;
                  const drawingColor = drawingObjectColor(drawing);
                  return (
                    <div
                      key={drawing.id}
                      role="button"
                      tabIndex={0}
                      data-drawing-nudge-id={drawing.id}
                      aria-pressed={selected}
                      className={`group flex items-center gap-2 rounded-md px-2 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring transition-colors ${selected ? "bg-blue-50 dark:bg-info-background text-blue-800 dark:text-link" : "text-slate-700 dark:text-secondary-text hover:bg-slate-100 dark:hover:bg-hover"}`}
                      onClick={event => { event.currentTarget.focus({ preventScroll: true }); setSelectedDrawingId(drawing.id); }}
                      onDoubleClick={() => { if (!drawingCommands.nudging) void openDrawingStyle(drawing.id); }}
                      onKeyDown={(event) => {
                        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                          event.preventDefault();
                          setSelectedDrawingId(drawing.id);
                        }
                      }}
                    >
                      {drawing.type === "ANCHORED_VWAP" ? <AnchoredVwapIcon /> : drawing.type === "FIXED_VOLUME_PROFILE" ? <ChartBar className="h-4 w-4 shrink-0" aria-hidden="true" /> :
                        drawing.type === "AB_CD" ? <Waypoints className="h-4 w-4 shrink-0" style={{ color: drawingColor }} aria-hidden="true" /> : isArrowDrawing(drawing) ? (drawing.type === "ARROW_UP"
                        ? <ArrowBigUp className="h-4 w-4 shrink-0" style={{ color: drawingColor }} aria-hidden="true" />
                        : <ArrowBigDown className="h-4 w-4 shrink-0" style={{ color: drawingColor }} aria-hidden="true" />)
                        : drawing.type === DRAWING_TYPE_RECTANGLE ? <Square className="h-4 w-4 shrink-0" style={{ color: drawingColor }} aria-hidden="true" /> : drawing.type === DRAWING_TYPE_TREND_LINE
                        ? <TrendingUp className="h-4 w-4 shrink-0" style={{ color: drawingColor, opacity: drawing.style.opacity / 100 }} />
                        : drawing.type === DRAWING_TYPE_TEXT ? <TextIcon className="h-4 w-4 shrink-0" style={{ color: drawingColor }} aria-hidden="true" />
                        : <span className="flex h-4 w-4 shrink-0 items-center justify-center font-mono text-[9px] font-bold" style={{ color: drawingColor }}>Fib</span>}
                      <span className="min-w-0 flex-1 truncate font-medium">{drawingObjectName(drawing, index + 1)}</span>
                      {drawing.type === "ANCHORED_VWAP" || drawing.type === "FIXED_VOLUME_PROFILE" || drawing.type === "AB_CD" || isArrowDrawing(drawing) || drawing.type === DRAWING_TYPE_RECTANGLE || drawing.type === DRAWING_TYPE_TEXT ? <Button type="button" variant="ghost" size="icon" disabled={pending}
                        data-text-settings={drawing.id} aria-label={drawingSettingsLabel(drawing)} onClick={event => { event.stopPropagation(); openDrawingStyle(drawing.id); }}>
                        <Settings2 className="h-4 w-4" aria-hidden="true" />
                      </Button> : null}
                      <button
                        type="button"
                        disabled={pending}
                        data-text-delete={drawing.id} aria-label={drawingDeleteLabel(drawing)}
                        className="rounded p-1 text-slate-400 dark:text-muted-foreground hover:bg-red-50 dark:hover:bg-negative-background hover:text-red-600 dark:hover:text-negative disabled:opacity-40"
                        onClick={(event) => {
                          event.stopPropagation();
                          void deleteDrawing(drawing.id);
                        }}
                      >
                        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  );
                }) : <p className="px-3 py-8 text-center text-xs text-slate-500 dark:text-muted-foreground">{copy.marketReplay.drawingObjectsEmpty}</p>}
              </div>
            </aside>
          ) : null}
          </ReplayPaneFrame> : null}
          {layout.dividers.map(divider => <ReplayPaneDivider key={divider.key} divider={divider} onRatio={ratio => layout.changeRatio(divider.key, ratio)} />)}
          {mounted.map(pane =>
            <ReplayDrawingPaneProvider key={pane} pane={pane}>
              <ReplaySecondaryPane pane={pane} core={core} live={core} rect={layout.panes.get(pane)} active={activePane === pane}
                period={periods[pane - 1]} sequence={replay.confirmedSequence} session={chartDisplay?.displaySession ?? replay.displaySession}
                cursorMode={cursorMode} onCursorChange={setCursorMode} controls={chartControls} toolbar={secondaryToolbar}
                register={registerPane} maximized={layout.maximized === pane} canMaximize={!layoutBusy && !draftActive}
                onActivate={() => layout.setActive(pane)} onMaximize={() => togglePane(pane)} reader={paneReader}
                blocked={Boolean(journalReview || correctionPending || checkingOrder || settingsDialog || confirmAction || layoutBusy)}
                webFullscreen={webFullscreen} toggleWebFullscreen={() => setWebFullscreen(current => !current)} />
            </ReplayDrawingPaneProvider>)}
        </div>
        {tradePanelOpen ? <ResizableTradePanel checking={Boolean(checkingOrder)} onClose={() => setTradePanelOpen(false)}>
          {paperSnapshot ? journalReview ? null : <PaperTradingPanel embedded priceTickSize={dataset.priceTickSize} snapshot={paperSnapshot} currentBar={currentBar} busy={tradingBusy} error={paperError} onSubmit={submitPaperOrder} onCancel={cancelPaperOrder} onUpdate={updatePaperOrder} onCancelScope={cancelPaperScope} /> : <div className="space-y-4">
            <Alert><AlertDescription>{copy.marketReplay.tradeAccountRequired}</AlertDescription></Alert>
            <div className="flex justify-end border-t pt-4"><Button type="button" onClick={() => { setTradePanelOpen(false); setSettingsDialog("paper"); }}>{copy.marketReplay.createAccountAction}</Button></div>
          </div>}
        </ResizableTradePanel> : null}
        </div>
        {randomDayError ? <Alert role="alert" className="shrink-0 rounded-none border-negative/40 bg-negative-background py-2"><AlertDescription>{randomDayError}</AlertDescription></Alert> : null}
        <ReplayPlaybackBar
          onRandomDay={replaySession?.mode === "RANDOM_TRAINING" ? () => void chooseRandomDay(draftActive) : undefined}
          choosingRandomDay={choosingRandomDay}
          onLocateDate={() => { void openDateDialog(); }}
          dateForwarding={dateForwarding}
          dateForwardStatus={forwardProgress ? copy.replaySessions.forwardProgress(forwardProgress.current, forwardProgress.target) : copy.replaySessions.forwarding}
          onStopDateForward={() => { cancelForwardRef.current = true; }}
          correctionPending={choosingRandomDay || correctionPending || dateForwarding || dateDialogOpen || dateDialogOpening || reviewReturning || Boolean(checkingOrder) || !!paperSnapshot?.propAccount?.state.result}
          replay={replay}
          sourceIntervalSeconds={dataset.sourceIntervalSeconds}
          paperSnapshot={paperSnapshot}
          currentBar={currentBar}
          displayUtcOffsetMinutes={displayUtcOffsetMinutes}
          revealedCount={revealedCount}
          replayCount={replayCount}
          statusText={statusText}
          retrying={retrying}
          playbackRequested={replay.status === "playing" || (retrying && wantsPlayback())}
          onToggle={togglePlayback}
          onNext={() => void revealNextBar()}
          onSpeedChange={changeSpeed}
          onFocusJournalEntry={entry => {
            void changeWorkspace(() => enterJournalReview({ sequence: entry.openedSequence, no: entry.no, globalNo: entry.globalNo }), true);
          }}
        />
      </div>

      {textDrawing.editor ? <TextSettingsDialog key={textDrawing.editor.key} editor={textDrawing.editor}
        onHistoryGroup={drawingCommands.textGroup}
        apiRef={textDrawing.apiRef}
        onAdopt={textDrawing.adopt} register={textDrawing.register} isCurrent={textDrawing.guard()}
        templates={textTemplates} onTemplatesChange={setTextTemplates} onPreview={textDrawing.preview} onClose={textDrawing.close}
        onRemove={(id, current) => runDrawingWrite(drawingWriteScope, async () => {
          if (!current()) throw new Error(copy.marketReplay.drawingDeleteError);
          await deleteTextDrawing(fetch, dataset.id, id);
          if (!current()) throw new Error(copy.marketReplay.drawingDeleteError);
          const next = drawingsLive.current.filter(item => item.id !== id);
          drawingsLive.current = next; setDrawings(next); setSelectedDrawingId(value => value === id ? null : value);
        })}
        onSave={(id, draft, clientId, current) => runDrawingWrite(drawingWriteScope, async () => {
          if (!current()) throw new Error(copy.marketReplay.textAutosaveError);
          const saved = await persistTextDrawing(fetch, dataset.id, id, draft, clientId);
          if (!current()) throw new Error(copy.marketReplay.textAutosaveError);
          const items = drawingsLive.current;
          const next = items.some(item => item.id === saved.id) ? items.map(item => item.id === saved.id ? saved : item) : [...items, saved];
          drawingsLive.current = next; setDrawings(next); setSelectedDrawingId(saved.id);
          setDefaultTextStyle({ ...saved.style }); return saved;
        })} /> : null}

      {(() => {
        const drawing = drawings.find(d => d.id === arrowStyleId);
        return drawing && isArrowDrawing(drawing) ? <ArrowSettingsDialog key={drawing.id} drawing={drawing}
          templates={arrowPreferences[drawing.type].templates}
          onTemplatesChange={templates => setArrowPreferences(current => ({ ...current, [drawing.type]: { ...current[drawing.type], templates } }))}
          onClose={() => setArrowStyleId(null)} onSave={async style => {
            if (!await updateDrawing(drawing.id, { style })) return false;
            setArrowPreferences(current => ({ ...current, [drawing.type]: { ...current[drawing.type], defaultStyle: { ...style } } }));
            return true;
          }} /> : null;
      })()}
      {(() => {
        const drawing = drawings.find(d => d.id === rectangleStyleId);
        return drawing?.type === DRAWING_TYPE_RECTANGLE ? <RectangleSettingsDialog key={drawing.id} drawing={drawing}
          templates={rectangleTemplates} onTemplatesChange={setRectangleTemplates} onClose={() => setRectangleStyleId(null)}
          onSave={async style => { const saved = await updateDrawing(drawing.id, { style }); if (saved) setDefaultRectangleStyle({ ...style }); return saved; }} /> : null;
      })()}
      <ChartStyleSettingsDialog
        open={settingsDialog === "candlesticks"}
        draft={chartStyleDraft}
        onDraftChange={setChartStyleDraft}
        onClose={() => { setChartStyleDraft(null); setSettingsDialog(null); }}
        onConfirm={style => {
          setChartStyle(style);
          setChartStyleDraft(null);
          setSettingsDialog(null);
        }}
      />

      <IndicatorSettingsDialog
        open={settingsDialog === "indicators"}
        onClose={() => setSettingsDialog(null)}
        candleCountdown={{
          enabled: candleCountdownEnabled,
          onChange: setCandleCountdownEnabled,
        }}
        volumeVisible={volumeVisible}
        volumeProfile={volumeProfile}
        onVolumeVisibleChange={setVolumeVisible}
        barCountConfig={barCountConfig}
        setBarCountConfig={setBarCountConfig}
        onBarCountRecentTradingDaysChange={updateBarCountRecentTradingDays}
        onBarCountIntervalChange={updateBarCountInterval}
        barCountError={barCountError}
        abrEnabled={abrEnabled}
        onAbrEnabledChange={setAbrEnabled}
        abrLength={abrLength}
        onAbrLengthChange={updateAbrLength}
        abrError={abrError}
        emaEnabled={emaEnabled}
        onEmaEnabledChange={setEmaEnabled}
        emaIndicators={emaIndicators}
        setEmaIndicators={setEmaIndicators}
        onEmaLengthChange={setEmaLength}
        onAddEma={addEma}
        emaError={emaError}
      />
      <Dialog open={settingsDialog === "paper" && !checkingOrder} keepMounted={settingsDialog === "paper"} title={paperSnapshot ? copy.marketReplay.accountSettings : copy.propPractice.createAccountTitle} description={paperSnapshot?.propAccount ? paperSnapshot.propAccount.state.phase === "FUNDED" ? copy.propPractice.payoutOverviewDescription : copy.propPractice.overviewDescription : paperSnapshot ? copy.marketReplay.accountSettingsDescription : copy.propPractice.createAccountHint} className={paperSnapshot ? "max-w-5xl" : "max-w-2xl"} onClose={() => setSettingsDialog(null)}>
        <div className="space-y-4">
          {replaySession && (paperSnapshot?.propAccount ?? replaySession.propAccount) ? <PropAccountPanel overview sessionId={replaySession.id} runtime={(paperSnapshot?.propAccount ?? replaySession.propAccount)!} tradingSnapshot={paperSnapshot} busy={paperBusy || dateForwarding || isLoading} archiveAction={paperSnapshot && !journalReview ? <Button type="button" variant="ghost" className="text-red-600 dark:text-negative" onClick={() => requestConfirmation("paper-clear")}><Trash2 className="h-4 w-4" />{copy.paperTrading.resetAccount}</Button> : undefined}
            onBeforeOpen={async () => { core.pausePlayback(); await core.advanceCompletionRef.current; await core.paperMutationChainRef.current; await engine.flushPreferences(); await engine.reloadPaper(); }} onChanged={engine.reloadPaper} /> : <PaperAccountStrip snapshot={paperSnapshot} compact overview />}
          {!paperSnapshot && !journalReview ? <PaperAccountCreateForm busy={tradingBusy} error={paperError} onCreate={createPaperAccount} /> : null}
          {paperSnapshot && !(replaySession && (paperSnapshot.propAccount ?? replaySession.propAccount)) && !journalReview && replaySession?.mode !== "RANDOM_TRAINING" ? <div className="flex justify-end border-t pt-4"><Button type="button" variant="ghost" className="text-red-600 dark:text-negative" onClick={() => requestConfirmation("paper-clear")}><Trash2 className="h-4 w-4" />{copy.paperTrading.resetAccount}</Button></div> : null}
        </div>
      </Dialog>
      {(() => {
        const drawing = drawings.find(item => item.id === styleDrawingId);
        if (drawing?.type === "ANCHORED_VWAP") return <AnchoredVwapSettings key={drawing.id} drawing={drawing} anchoredVwap={anchoredVwap}
          onSave={style => updateDrawing(drawing.id, { style })} onClose={() => setStyleDrawingId(null)} />;
        if (drawing?.type === "FIXED_VOLUME_PROFILE") return <FixedVolumeProfileSettings key={drawing.id} style={drawing.style}
          onClose={() => setStyleDrawingId(null)} onSave={(style) => updateDrawing(drawing.id, { style })} />;
        if (drawing?.type === "AB_CD" && styleDraft && "levels" in styleDraft) return <AbcdSettingsDialog key={drawing.id}
          draft={styleDraft} onDraftChange={setStyleDraft} templates={abcdPreferences.templates}
          onTemplatesChange={templates => setAbcdPreferences(current => ({ ...current, templates }))}
          onClose={() => { setStyleDrawingId(null); setStyleDraft(null); }}
          onSave={async style => {
            if (!await updateDrawing(drawing.id, { style })) return false;
            setAbcdPreferences(current => ({ ...current, defaultStyle: style }));
            return true;
          }} />;
        return (drawing?.type === "TREND_LINE" || drawing?.type === "FIB_RETRACEMENT") && styleDraft ? <LineSettingsDialog key={drawing.id}
          drawing={drawing} draft={styleDraft} onDraftChange={setStyleDraft}
          templates={drawing.type === DRAWING_TYPE_FIB_RETRACEMENT ? fibonacciTemplates : trendLineTemplates}
          onTemplatesChange={templates => {
            if (drawing.type === DRAWING_TYPE_FIB_RETRACEMENT) setFibonacciTemplates(templates as typeof fibonacciTemplates);
            else setTrendLineTemplates(templates as typeof trendLineTemplates);
          }} onClose={() => { setStyleDrawingId(null); setStyleDraft(null); }}
          onSave={async style => {
            if (!await updateDrawing(drawing.id, { style })) return false;
            if (drawing.type === DRAWING_TYPE_FIB_RETRACEMENT) setDefaultFibonacciStyle(cloneFibonacciStyle(style as FibonacciRetracementStyle));
            else setDefaultTrendLineStyle({ ...style as TrendLineStyle });
            return true;
          }} /> : null;
      })()}
      <ConfirmDialog
        open={Boolean(confirmAction)}
        isLoading={confirmationBusy}
        title={confirmAction === "paper-clear" ? copy.replaySessions.archiveTitle : copy.replaySessions.restartTitle}
        description={confirmAction === "paper-clear" ? copy.replaySessions.archiveDescription : `${copy.replaySessions.restartDescription} ${restartWalletHint} ${replaySession ? copy.userGrowth.restartOwnership(replaySession.owner?.nickname ?? copy.userGrowth.unowned, eligibilityLabel(replaySession)) : ""}`}
        onCancel={() => {
          const suspension = confirmationSuspensionRef.current;
          confirmationSuspensionRef.current = null;
          setConfirmAction(null);
          restorePlayback(suspension);
        }}
        onConfirm={applyConfirmedAction}
      />
      {dateDialogOpen ? <ReplayDateDialog key={displayUtcOffsetMinutes} open currentTime={currentSourceBar?.timestamp ?? dataset.startTime} minimum={dateDialogMinimum} maximum={replaySession?.mode === "RANDOM_TRAINING" ? dateDialogMaximum ?? dataset.startTime : dataset.endTime} displayUtcOffsetMinutes={displayUtcOffsetMinutes} allowForward={replaySession?.mode === "LIVE_REPLAY"} onClose={() => setDateDialogOpen(false)} onLocate={locateReplayDate} /> : null}
      <ReplayStartDialog
        open={startDialogOpen}
        value={startDialogValue}
        minimum={dateTimeLocalValue(dataset.startTime, dataset.timezone)}
        maximum={dateTimeLocalValue(dataset.endTime, dataset.timezone)}
        timezone={dataset.timezone}
        busy={startDialogBusy}
        error={startError}
        onChange={setStartDialogValue}
        onCancel={closeStartDialog}
        onConfirm={(value) => void applyNewReplayStart(value)}
      >{replaySession && <p className="text-sm text-slate-700 dark:text-secondary-text">{copy.userGrowth.restartOwnership(replaySession.owner?.nickname ?? copy.userGrowth.unowned, eligibilityLabel(replaySession))} {restartWalletHint}</p>}</ReplayStartDialog>
    </>)}
    </ReplayCorrectionProvider>
  );
}
