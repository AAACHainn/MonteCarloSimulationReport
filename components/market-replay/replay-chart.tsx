"use client";


import { aggregateHasGap, aggregatePhase } from "@/lib/market-replay/bar-quality";
import { formatInteger, formatNumber } from "@/lib/format";
import { useEffect, useId, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { EyeOff, Grid2X2, GripHorizontal, GripVertical, Link2, Loader2, LogOut, Play, RotateCcw, Settings, ShieldAlert, Undo2, X } from "lucide-react";
import { RiskDefaultsDialog } from "./risk-defaults-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isClosingOrder } from "@/lib/paper-trading/training-gate";
import { copy } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatUtcDateTime, formatUtcOffset } from "@/lib/market-replay/display-timezone";
import { formatPriceForTick } from "@/lib/market-replay/price-ticks";
import { number, money, compactVolume, formatAbrValue, sizingErrorText, orderTypeLabel } from "./replay-chart-shared";
import type { ReplayChartProps } from "./replay-chart-shared";
export type { ReplayVisibleSequenceRange } from "./replay-chart-shared";
import { useReplayChartCore } from "./use-replay-chart-core";
import { useReplayChartSetup } from "./use-replay-chart-setup";
import { useReplayChartDrawingPointer } from "./use-replay-chart-drawing-pointer";
import { useReplayChartClipboard } from "./use-replay-chart-clipboard";
import { useReplayChartMeasurement } from "./use-replay-chart-measurement";
import { useReplayChartOrderInteractions } from "./use-replay-chart-order-interactions";
import { useReplayChartActions } from "./use-replay-chart-actions";
import { useProtectiveExitControls, type AttachmentSource } from "./use-protective-exit-controls";
import { ProtectiveOrderDialog } from "./protective-order-dialog";
import { AttachProtectionDialog } from "./attach-protection-dialog";
import { canAttachPendingProtection, canAttachPositionProtection, estimateProtectiveExit, positionProtectionKey, protectiveQuantityMode, PROTECTIVE_PRICE_FIELDS } from "@/lib/paper-trading/protective-orders";
import { formatRMultiple, protectiveOrderRReference, rMultipleAtPrice } from "@/lib/paper-trading/line-r-multiple";
import { layoutPriceLineLabels } from "@/lib/market-replay/price-lines";
import { isReplayPaneMaximizeGesture } from "@/lib/market-replay/keyboard-shortcuts";
import { useProtectiveLineDisplay } from "./use-protective-line-display";
import { useAnchoredVwapChart } from "./use-anchored-vwap-chart";
import { useVolumeProfileChart } from "./use-volume-profile-chart";

export function ReplayChart(props: ReplayChartProps) {
  const core = useReplayChartCore(props);
  const setup = useReplayChartSetup(core);
  const profiles = useVolumeProfileChart(core, props);
  const avwap = useAnchoredVwapChart(core, props);
  const vwapCopy = copy.marketReplay.anchoredVwap;
  const vwapStatus = avwap.error ?? (avwap.loading ? vwapCopy.loading : avwap.empty ? vwapCopy.empty : null);
  const vwapMissing = !avwap.error && !avwap.loading && avwap.missing > 0 ? vwapCopy.missing(avwap.missing) : null;
  useReplayChartClipboard(core);
  useReplayChartDrawingPointer(core);
  useReplayChartMeasurement(core);
  useReplayChartOrderInteractions(core, setup);
  const actions = useReplayChartActions(core, setup);
  const exits = useProtectiveExitControls(core);
  const protectiveDisplay = useProtectiveLineDisplay();
  const {
    visibilityScope, setHiddenBoundary, hiddenAfter, visibleBars, containerRef, interactionRef,
    orderTicketRef, orderTicketDragRef, contextMenu, setContextMenu, contextMenuRef, abrTooltip,
    setAbrTooltip, measurement, draft, setDraft, orderTicketPosition, setOrderTicketPosition,
    defaultSaved, setDefaultSaved, draftError, setDraftError, lineActions, latest,
    riskPreferences, riskSettingsOpen, setRiskSettingsOpen,
    currentPrice, hasPendingClose, priceTickSize, bars, displayUtcOffsetMinutes, gridVisible,
    onToggleGrid, abrEnabled, abrLength, paperSnapshot, tradeAnnotationsTruncated, tradeAnnotationsVisible,
    readOnly, paperBusy, paperError, onCancelOrder, onClosePosition, entryCheckOpen,
    onOpenPaperAccount, onRewindToBar,
  } = core;
  const {
    draftSizing,
  } = setup;
  const {
    openContextMenu, resetChartView, createDraft, setDraftPrice, setTargetR, saveDefaults, saveRiskSettings, riskBalance,
    tradeBlockReason, setTradeBlockReason,
    submitDraft, contextEntryOrderTypes, measurementColor, measurementGeometry, measurementDuration, measurementLabelLeft,
    measurementLabelTop,
  } = actions;
  const appliedResetRevision = useRef(props.viewportResetRevision);
  const resetDisabledReasonId = useId();
  // Data and focus effects run before applying a reset for a replacement window.
  useEffect(() => {
    if (props.viewportResetRevision === undefined || props.viewportResetRevision === appliedResetRevision.current) return;
    appliedResetRevision.current = props.viewportResetRevision;
    resetChartView();
  }, [props.viewportResetRevision, resetChartView]);
  const statusBar = hiddenAfter ? visibleBars.at(-1) : latest;
  const positionPnl = paperSnapshot ? Number(paperSnapshot.stats.unrealizedPnl.toFixed(2)) || 0 : null;
  const paneHeight = core.chartRef.current?.panes()[0]?.getHeight() ?? 0;
  const tradingAllowed = !readOnly && !props.observeTrades;
  const lineLabelY = layoutPriceLineLabels(lineActions.map(action => action.y), paneHeight);
  return (
    <div
      ref={interactionRef}
      tabIndex={props.onArmAvwap ? 0 : -1}
      data-drawing-nudge-chart
      className="relative h-full min-h-0 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onContextMenu={openContextMenu}
      onPointerDownCapture={event => {
        if (!props.onToggleMaximize || !isReplayPaneMaximizeGesture(event)
          || core.drawingToolRef.current || core.drawingDraftRef.current || core.drawingPreviewRef.current
          || core.measurementArmedRef.current || core.measurementRef.current || core.textEditRef.current
          || !containerRef.current?.contains(event.target as Node)) return;
        const chart = core.chartRef.current;
        const bounds = containerRef.current.getBoundingClientRect();
        const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
        if (!chart || x < 0 || y < 0 || x >= chart.timeScale().width() || y >= (chart.panes()[0]?.getHeight() ?? 0)) return;
        event.preventDefault();
        event.stopPropagation();
        props.onToggleMaximize();
      }}
      onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
        if (!(event.target as HTMLElement).closest("[data-context-menu]")) setContextMenu(null);
        if (props.onArmAvwap && event.button === 0 && containerRef.current?.contains(event.target as Node)) {
          interactionRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div
        ref={containerRef}
        className={`h-full w-full overflow-hidden bg-white dark:bg-card ${props.compact ? "min-h-0" : "min-h-[240px]"}`}
        data-replay-price-chart
        aria-label={copy.marketReplay.chartAriaLabel}
        data-bar-count={bars.length}
        data-visible-bar-count={visibleBars.length}
      />
      {(props.drawingTool === "FIXED_VOLUME_PROFILE" || props.drawingTool === "ANCHORED_VWAP") && <p role="status" className="pointer-events-none absolute bottom-12 left-3 right-3 z-10 w-fit max-w-[calc(100%-1.5rem)] rounded border bg-card px-2 py-1 text-xs text-foreground">
        {props.drawingTool === "ANCHORED_VWAP" ? vwapCopy.picking : copy.marketReplay.volumeProfile.picking}
      </p>}
      {(profiles.error || profiles.outsideRthNotice) && <Alert role={profiles.error ? "alert" : "status"}
        aria-hidden={!profiles.error && profiles.outsideRthNotice === "fading" ? true : undefined}
        className={cn("absolute bottom-24 left-3 z-10 flex w-auto max-w-[calc(100%-1.5rem)] items-center gap-2 bg-card px-2 py-1 text-xs",
          !profiles.error && "pointer-events-none transition-opacity duration-200 motion-reduce:transition-none",
          !profiles.error && profiles.outsideRthNotice === "fading" && "opacity-0")}>
        <span>{profiles.error ?? copy.marketReplay.volumeProfile.outsideRth}</span>
        {profiles.error && <Button variant="outline" size="sm" onClick={profiles.retry}>{copy.marketReplay.volumeProfile.retry}</Button>}
      </Alert>}
      {(vwapStatus || vwapMissing) && <Alert role={avwap.error ? "alert" : "status"}
        className="absolute bottom-36 left-3 z-10 flex w-auto max-w-[calc(100%-1.5rem)] items-center gap-2 bg-card px-2 py-1 text-xs">
        <span>{vwapStatus}{vwapStatus && vwapMissing && " · "}{vwapMissing}</span>
        {avwap.error && <Button variant="outline" size="sm" onClick={avwap.retry}>{vwapCopy.retry}</Button>}
      </Alert>}
      <Dialog open={tradeBlockReason !== null} title={copy.propPractice.orderBlockedTitle} description={tradeBlockReason ?? undefined} className="max-w-md" onClose={() => setTradeBlockReason(null)}>
        <div className="flex justify-end"><Button onClick={() => setTradeBlockReason(null)}>{copy.common.confirm}</Button></div>
      </Dialog>

      {hiddenAfter && !props.historicalPlaybackActive ? <Alert data-hidden-bars-notice role="status" aria-live="polite"
        className="absolute bottom-3 left-3 z-30 flex w-auto max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 bg-white/95 dark:bg-card/95 px-3 py-2 shadow-lg backdrop-blur">
        <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-secondary-text"><EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" />{copy.marketReplay.subsequentBarsHidden}</span>
        <Button type="button" variant="outline" size="sm" className="min-h-10 sm:min-h-8" data-testid="restore-subsequent-bars" aria-label={copy.marketReplay.restoreSubsequentBars}
          onClick={() => { setHiddenBoundary(null); setAbrTooltip(null); }}>{copy.marketReplay.restoreSubsequentBars}</Button>
      </Alert> : null}

      {tradeAnnotationsVisible && tradeAnnotationsTruncated ? (
        <div className="pointer-events-none absolute right-3 top-3 z-20 rounded-md bg-amber-50/95 dark:bg-warning-background/95 px-2 py-1 text-[11px] text-amber-800 dark:text-warning shadow-sm backdrop-blur">
          {copy.paperTrading.tradeAnnotationLimit(100)}
        </div>
      ) : null}

      {abrTooltip ? (
        <div
          data-testid="abr-bar-tooltip"
          className="pointer-events-none absolute z-30 w-[196px] rounded-md border border-slate-200 dark:border-border bg-white/95 dark:bg-card/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur"
          style={{ left: abrTooltip.left, top: abrTooltip.top }}
        >
          <div className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-1.5">
            {abrEnabled ? (
              <>
                <span className="font-medium text-slate-600 dark:text-secondary-text">{copy.marketReplay.abrName(abrLength)}</span>
                <span className="font-mono font-semibold text-slate-950 dark:text-foreground">{formatAbrValue(abrTooltip.value, priceTickSize)}</span>
              </>
            ) : null}
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.abrOpen}</span>
            <span className="font-mono font-semibold text-slate-950 dark:text-foreground">{formatPriceForTick(abrTooltip.bar.open, priceTickSize)}</span>
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.abrHigh}</span>
            <span className="font-mono font-semibold text-slate-950 dark:text-foreground">{formatPriceForTick(abrTooltip.bar.high, priceTickSize)}</span>
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.abrLow}</span>
            <span className="font-mono font-semibold text-slate-950 dark:text-foreground">{formatPriceForTick(abrTooltip.bar.low, priceTickSize)}</span>
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.abrClose}</span>
            <span className="font-mono font-semibold text-slate-950 dark:text-foreground">{formatPriceForTick(abrTooltip.bar.close, priceTickSize)}</span>
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.barEmission.phaseLabel}</span>
            <span className="text-right text-slate-950 dark:text-foreground">{copy.marketReplay.barEmission.phase[aggregatePhase(abrTooltip.bar)]}</span>
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.barEmission.qualityLabel}</span>
            <span className={aggregateHasGap(abrTooltip.bar) ? "text-right text-amber-800 dark:text-warning" : "text-right text-slate-950 dark:text-foreground"}>{copy.marketReplay.barEmission.quality[abrTooltip.bar.quality ?? (aggregateHasGap(abrTooltip.bar) ? "GAP" : "UNKNOWN")]}</span>
            <span className="text-slate-600 dark:text-secondary-text">{copy.marketReplay.barEmission.records}</span>
            <span className="text-right font-mono tabular-nums text-slate-950 dark:text-foreground">{formatInteger(abrTooltip.bar.sourceCount)} / {formatInteger(abrTooltip.bar.expectedCount)}</span>
          </div>
        </div>
      ) : null}

      {measurement && measurementGeometry ? (
        <div
          data-testid="chart-measurement"
          className="pointer-events-none absolute left-0 top-0 z-10 overflow-hidden"
          style={{ width: measurement.paneWidth, height: measurement.paneHeight }}
        >
          <svg
            aria-hidden="true"
            className="absolute inset-0"
            width={measurement.paneWidth}
            height={measurement.paneHeight}
            viewBox={`0 0 ${measurement.paneWidth} ${measurement.paneHeight}`}
          >
            <rect
              x={measurementGeometry.left}
              y={measurementGeometry.top}
              width={measurementGeometry.width}
              height={measurementGeometry.height}
              fill={measurementColor}
              fillOpacity="0.16"
            />
            <line
              x1={measurementGeometry.left}
              y1={measurementGeometry.middleY}
              x2={measurementGeometry.right}
              y2={measurementGeometry.middleY}
              stroke={measurementColor}
              strokeWidth="1.25"
              opacity="0.9"
            />
            <line
              x1={measurementGeometry.middleX}
              y1={measurementGeometry.top}
              x2={measurementGeometry.middleX}
              y2={measurementGeometry.bottom}
              stroke={measurementColor}
              strokeWidth="1.25"
              opacity="0.9"
            />
          </svg>
          <div
            className="absolute min-w-[176px] -translate-x-1/2 rounded-md px-3 py-2 text-center text-xs font-medium leading-5 text-white shadow-lg"
            style={{ left: measurementLabelLeft, top: measurementLabelTop, backgroundColor: measurementColor }}
          >
            <div className="font-mono font-semibold">
              {formatPriceForTick(measurement.stats.priceChange, priceTickSize)}
              {" "}({measurement.stats.percentageChange.toFixed(2)}%){" "}
              {measurement.stats.tickChange.toLocaleString("zh-CN")}
            </div>
            <div>{copy.marketReplay.measurementSpan(measurement.stats.barCount, measurementDuration)}</div>
            {measurement.stats.volume !== null ? (
              <div>{copy.marketReplay.measurementVolume(compactVolume(measurement.stats.volume))}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      {lineActions.map((action, index) => Math.abs(lineLabelY[index] - action.y) > 1 ? <svg key={action.key} aria-hidden="true" className="pointer-events-none absolute right-12 top-0 z-10" width="16" height={paneHeight}>
        <path d={"M 16 " + action.y + " H 8 V " + lineLabelY[index] + " H 0"} stroke={action.color} fill="none" />
      </svg> : null)}
      {lineActions.map((action, index) => {
        const order = action.orderId ? paperSnapshot?.activeOrders.find((order) => order.id === action.orderId) : null;
        const protective = order?.isProtective ? order : null;
        const isLong = order ? order.side === "BUY" : (paperSnapshot?.session.netQuantity ?? 0) > 0;
        const attachments = tradingAllowed ? PROTECTIVE_PRICE_FIELDS.flatMap((field): AttachmentSource[] => {
          if (order && canAttachPendingProtection(order, field)) return [{ kind: "pending", orderId: order.id, field }];
          if (action.kind === "close" && paperSnapshot && core.onAttachPositionProtection
            && canAttachPositionProtection(paperSnapshot.session, paperSnapshot.activeOrders, field)) {
            return [{ kind: "position", positionKey: positionProtectionKey(paperSnapshot), field }];
          }
          return [];
        }) : [];
        const showHandle = Boolean(protective && tradingAllowed && core.onCreatePartialExit);
        const canDrag = tradingAllowed && action.kind === "cancel";
        let detail = showHandle ? "" : action.label;
        let projectedPnl = 0;
        let amount: string | null = null;
        if (protective && paperSnapshot) {
          const estimate = estimateProtectiveExit(protective, paperSnapshot.session, action.price);
          const fields = showHandle ? [] : [action.label];
          if (protectiveDisplay.quantity) {
            const quantity = formatNumber(estimate.quantity);
            fields.push(protectiveQuantityMode(protective) === "ALL" ? copy.paperTrading.exitAllLabel(quantity) : copy.paperTrading.exitQuantityLabel(quantity));
          }
          if (protectiveDisplay.risk) fields.push(formatRMultiple(rMultipleAtPrice(protectiveOrderRReference(paperSnapshot, protective), action.price)));
          if (protectiveDisplay.difference && estimate.difference !== null) {
            fields.push(copy.paperTrading.exitPriceDifference(formatPriceForTick(estimate.difference, priceTickSize)));
          }
          detail = fields.join(" · ");
          if (protectiveDisplay.amount) {
            projectedPnl = estimate.pnl === null ? 0 : Number(estimate.pnl.toFixed(2)) || 0;
            amount = estimate.pnl === null ? copy.common.dash : `${projectedPnl > 0 ? "+" : ""}${formatNumber(projectedPnl)}`;
          }
        }
        return (
        <div
          key={action.key}
          data-line-action
          data-testid={`line-action-${action.kind}-${action.key}`}
          className={`group/line absolute right-16 z-20 flex max-w-[calc(100%-5rem)] -translate-y-1/2 items-center rounded-md border bg-white/95 text-xs shadow-sm backdrop-blur dark:bg-card/95 ${attachments.length ? "hover:z-30 focus-within:z-30" : "overflow-hidden"}`}
          style={{ top: lineLabelY[index], borderColor: `${action.color}66`, color: action.color }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {attachments.map(source => {
            const { field } = source;
            const stop = field === "stopLoss";
            const label = stop ? "SL" : "TP";
            const above = stop !== isLong;
            const nearEdge = above ? lineLabelY[index] < 50 : paneHeight > 0 && paneHeight - lineLabelY[index] < 50;
            const placement = nearEdge ? "right-full top-0 pr-1" : above ? "bottom-full left-2 pb-1 before:bottom-0" : "left-2 top-full pt-1 before:top-0";
            const connector = nearEdge ? "" : "before:pointer-events-none before:absolute before:left-5 before:h-1 before:border-l before:border-border before:content-['']";
            const tone = stop
              ? "text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:text-negative dark:hover:border-negative/40 dark:hover:bg-negative-background dark:hover:text-negative"
              : "text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:text-positive dark:hover:border-positive/40 dark:hover:bg-positive-background dark:hover:text-positive";
            return <div key={field}
              className={`pointer-events-none absolute opacity-0 group-hover/line:pointer-events-auto group-hover/line:opacity-100 group-focus-within/line:pointer-events-auto group-focus-within/line:opacity-100 ${placement} ${connector}`}>
              <Button type="button" variant="outline" size="sm" data-attach-protection={field}
                className={`h-7 min-w-12 cursor-ns-resize touch-none gap-1 rounded-full bg-card/95 px-1.5 font-mono text-xs font-semibold shadow-sm ${tone}`}
                disabled={paperBusy || entryCheckOpen || Boolean(draft) || (source.kind === "position" && hasPendingClose)}
                aria-label={copy.paperTrading.attachProtection(label)} title={copy.paperTrading.attachProtectionHint(label)}
                onPointerDown={event => exits.begin(event, source)} onPointerMove={exits.move} onPointerUp={event => void exits.end(event)}
                onPointerCancel={exits.cancel} onLostPointerCapture={exits.cancel}
                onClick={event => { if (event.detail === 0) void exits.openSettings(source); }}>
                <GripVertical className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                {label}
              </Button>
            </div>;
          })}
          {protective && showHandle ? <Button type="button" variant="ghost" size="sm"
            className="h-8 shrink-0 cursor-ns-resize touch-none rounded-none border-r px-2"
            disabled={paperBusy || entryCheckOpen || Boolean(draft)}
            aria-label={copy.paperTrading.exitDragHint(action.label)}
            title={copy.paperTrading.exitDragHint(action.label)}
            onPointerDown={(event) => exits.begin(event, protective.id)}
            onPointerMove={exits.move} onPointerUp={(event) => void exits.end(event)}
            onPointerCancel={exits.cancel} onLostPointerCapture={exits.cancel}
            onClick={(event) => { if (event.detail === 0) void exits.openSettings(protective.id); }}>
            {action.label}
          </Button> : null}
          {detail ? <span
            onDoubleClick={protective && tradingAllowed ? () => void exits.openSettings(protective.id) : undefined}
            data-line-drag-key={canDrag ? action.key : undefined}
            className={`truncate px-2 py-1 font-medium${canDrag ? " cursor-ns-resize touch-none" : ""}`}
            title={canDrag ? copy.paperTrading.dragHint : undefined}
          >
            {detail}
          </span> : null}
          {amount !== null && paperSnapshot ? <span
            data-protective-line-amount
            onDoubleClick={protective && tradingAllowed ? () => void exits.openSettings(protective.id) : undefined}
            data-line-drag-key={canDrag ? action.key : undefined}
            className={`truncate px-2 py-1 tabular-nums${detail ? " border-l" : ""}${canDrag ? " cursor-ns-resize touch-none" : ""} ${projectedPnl > 0 ? "text-emerald-700 dark:text-positive" : projectedPnl < 0 ? "text-red-700 dark:text-negative" : "text-slate-600 dark:text-secondary-text"}`}
            style={{ borderColor: `${action.color}44` }}
            title={copy.paperTrading.exitProjectedPnl(amount, paperSnapshot.session.currency)}
          >{amount}</span> : null}
          {action.kind === "close" && positionPnl !== null ? <span
            className="shrink-0 border-l px-2 py-1 tabular-nums"
            style={{ borderColor: `${action.color}44` }}
            title={paperSnapshot?.session.currency}
          >
            {copy.paperTrading.positionPnl}<span className={positionPnl > 0 ? "text-emerald-700 dark:text-positive" : positionPnl < 0 ? "text-red-700 dark:text-negative" : "text-slate-600 dark:text-secondary-text"}>
              {positionPnl > 0 ? "+" : ""}{formatNumber(positionPnl)}
            </span>
          </span> : null}
          {protective && tradingAllowed ? <Button type="button" variant="ghost" size="sm" className="h-8 w-8 shrink-0 rounded-none border-l px-1"
            aria-label={copy.paperTrading.exitSettings(action.label)}
            title={copy.paperTrading.exitSettings(action.label)} disabled={paperBusy || entryCheckOpen || Boolean(draft)}
            onClick={() => void exits.openSettings(protective.id)}>
            <Settings className="h-4 w-4" aria-hidden="true" />
          </Button> : null}
          {tradingAllowed ? <button
            type="button"
            className="flex shrink-0 items-center gap-1 border-l px-2 py-1 font-semibold hover:bg-slate-50 dark:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
            style={{ borderColor: `${action.color}44` }}
            disabled={paperBusy || (action.kind === "close" && hasPendingClose)}
            aria-label={action.kind === "cancel" ? copy.paperTrading.cancelOrderFromLine(action.label) : copy.paperTrading.oneClickClose}
            onClick={() => action.kind === "cancel" && action.orderId ? void onCancelOrder(action.orderId) : void onClosePosition()}
          >
            {action.kind === "cancel" ? <X className="h-3 w-3" /> : <LogOut className="h-3 w-3" />}
            {action.kind === "cancel" ? copy.paperTrading.cancelFromLine : hasPendingClose ? copy.paperTrading.closePending : copy.paperTrading.oneClickClose}
          </button> : null}
        </div>
      ); })}

      {exits.preview ? <div data-testid="partial-exit-preview" className={"pointer-events-none absolute left-0 right-16 z-30 border-t border-dashed " + (exits.preview.valid ? exits.preview.stop ? "border-red-600 dark:border-negative text-red-700 dark:text-negative" : "border-emerald-600 dark:border-positive text-emerald-700 dark:text-positive" : "border-red-600 dark:border-negative text-red-700 dark:text-negative")} style={{ top: exits.preview.y }}>
        <span className="absolute left-3 -translate-y-full rounded-md border bg-white dark:bg-card px-2 py-1 text-xs tabular-nums">{exits.preview.valid ? exits.preview.label : copy.paperTrading.invalidBracket}</span>
      </div> : null}
      {exits.notice || (paperError && !draft && !exits.selection && !exits.attachment) ? <Alert role={paperError || exits.noticeError ? "alert" : "status"} aria-live="polite" className={"absolute bottom-10 left-3 z-30 w-auto max-w-md px-3 py-2 text-sm shadow-sm " + (paperError || exits.noticeError ? "border-red-200 dark:border-negative/40 bg-red-50 dark:bg-negative-background text-red-700 dark:text-negative" : "border-emerald-200 dark:border-positive/40 bg-emerald-50 dark:bg-positive-background text-emerald-700 dark:text-positive")}>{paperError ?? exits.notice}</Alert> : null}
      {exits.selection && paperSnapshot ? <ProtectiveOrderDialog
        key={exits.selection.scope + exits.selection.order.id + String(exits.selection.creating)}
        order={exits.selection.order} creating={exits.selection.creating}
        netQuantity={paperSnapshot.session.netQuantity} currentPrice={exits.selection.sourceClose} priceTickSize={priceTickSize}
        busy={paperBusy} error={paperError} available={Boolean(exits.selectedOrder)} display={protectiveDisplay}
        onSave={exits.save} onAdd={exits.add} onClose={exits.close} /> : null}
      {exits.attachment ? <AttachProtectionDialog key={`${exits.attachment.scope}:${exits.attachment.source.kind}:${exits.attachment.source.field}`}
        field={exits.attachment.source.field} isValidPrice={exits.attachmentExit?.validPrice} priceTickSize={priceTickSize}
        busy={paperBusy} error={paperError} onSave={exits.saveAttachment} onClose={exits.close} /> : null}

      {core.chartDisplay.chartType === "line" ? <div data-chart-display-label className="pointer-events-none absolute left-3 top-3 z-20 rounded-md border bg-card/90 px-2 py-1 text-xs text-foreground shadow-sm">
        {copy.marketReplay.lineChartLabel(copy.marketReplay.linePriceSources[core.chartDisplay.line.priceSource])}
      </div> : null}
      {statusBar && (aggregatePhase(statusBar) === "FORMING" || aggregateHasGap(statusBar)) ? (
        <div className={`pointer-events-none absolute left-3 ${core.chartDisplay.chartType === "line" ? "top-12" : "top-3"} z-20 rounded-md px-2 py-1 text-xs shadow-sm ${aggregateHasGap(statusBar) ? "bg-amber-100 dark:bg-warning-background text-amber-900 dark:text-warning" : "bg-blue-50 dark:bg-info-background text-blue-800 dark:text-link"}`}>
          {aggregateHasGap(statusBar) ? copy.marketReplay.incompleteBar(statusBar.sourceCount, statusBar.expectedCount) : copy.marketReplay.formingBar(statusBar.sourceCount, statusBar.expectedCount)}
        </div>
      ) : null}

      {tradingAllowed && !draft && paperSnapshot && latest ? <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-slate-200 dark:border-border bg-white/90 dark:bg-card/90 px-2 py-1 text-[11px] text-slate-500 dark:text-muted-foreground shadow-sm backdrop-blur">{copy.paperTrading.rightClickHint}</div> : null}

      {contextMenu ? (
        <div ref={contextMenuRef} data-context-menu role="menu" className="absolute z-40 max-h-[calc(100%-1rem)] w-[220px] max-w-[calc(100%-1rem)] overflow-y-auto rounded-lg border border-slate-200 dark:border-border bg-white dark:bg-card p-1.5 shadow-xl" style={{ left: contextMenu.x, top: contextMenu.y }}>
          <Button type="button" role="menuitem" variant="ghost" data-testid="context-reset-chart-view"
            disabled={Boolean(props.resetChartViewDisabledReason)}
            aria-describedby={props.resetChartViewDisabledReason ? resetDisabledReasonId : undefined}
            className="w-full justify-start px-2 text-left font-medium text-slate-700 dark:text-secondary-text" onClick={() => {
              setContextMenu(null);
              const chart = core.chartRef.current;
              const revision = core.viewportInteractionRevisionRef.current;
              const isCurrent = () => chart === core.chartRef.current && revision === core.viewportInteractionRevisionRef.current;
              if (!props.onResetChartView?.(isCurrent)) resetChartView();
            }}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />{copy.marketReplay.resetChartView}
          </Button>
          {props.resetChartViewDisabledReason ? <p id={resetDisabledReasonId} className="px-2 pb-1 text-xs text-muted-foreground">
            {props.resetChartViewDisabledReason}
          </p> : null}
          {readOnly && props.onStartHistoricalPlayback && contextMenu.hideAfter ? <Button type="button" role="menuitem" variant="ghost"
            data-testid="context-start-historical-playback" className="w-full justify-start px-2 text-left font-medium text-slate-700 dark:text-secondary-text"
            onClick={() => { const target = contextMenu.hideAfter; setContextMenu(null); setAbrTooltip(null); if (target) props.onStartHistoricalPlayback?.(target); }}>
            <Play className="h-4 w-4" aria-hidden="true" />{copy.marketReplay.startHistoricalPlayback}
          </Button> : null}
          {contextMenu.hideAfter ? <Button type="button" role="menuitem" variant="ghost" data-testid="context-hide-subsequent-bars"
            className="w-full justify-start px-2 text-left font-medium text-slate-700 dark:text-secondary-text"
            onClick={() => { const target = contextMenu.hideAfter; if (target) setHiddenBoundary({ scope: visibilityScope, target }); setContextMenu(null); setAbrTooltip(null); }}>
            <EyeOff className="h-4 w-4" aria-hidden="true" />{copy.marketReplay.hideSubsequentBars}
          </Button> : null}
          {tradingAllowed ? <>
          <div className="mb-1 border-b pb-1">
            {onToggleGrid ? (
              <Button
                type="button"
                role="menuitem"
                variant="ghost"
                className="w-full justify-start px-2 text-left font-medium text-slate-700 dark:text-secondary-text"
                onClick={() => { onToggleGrid(); setContextMenu(null); }}
              >
                <Grid2X2 className="h-4 w-4" aria-hidden="true" />
                {gridVisible ? copy.marketReplay.hideBackgroundGrid : copy.marketReplay.showBackgroundGrid}
              </Button>
            ) : null}
          </div>
          {onRewindToBar && contextMenu.rewindTarget ? <div className="mb-1 border-b pb-1">
            <Button type="button" role="menuitem" variant="ghost" data-testid="context-rewind-to-bar" disabled={paperBusy || entryCheckOpen}
              className="w-full justify-start px-2 text-left text-slate-700 dark:text-secondary-text" title={paperBusy ? copy.replaySessions.rewindWait : undefined}
              onClick={() => { const target = contextMenu.rewindTarget; setContextMenu(null); if (target) onRewindToBar(target); }}>
              <Undo2 className="h-4 w-4" aria-hidden="true" />{copy.replaySessions.rewindToBar}
            </Button>
            <p className="px-2 pb-1 text-xs tabular-nums text-slate-600 dark:text-secondary-text">{copy.replaySessions.rewindSelectedBar} · {formatUtcOffset(displayUtcOffsetMinutes)}<br />{formatUtcDateTime(contextMenu.rewindTarget.timestamp, displayUtcOffsetMinutes)}</p>
            {paperBusy ? <p className="px-2 pb-1 text-xs text-slate-600 dark:text-secondary-text">{copy.replaySessions.rewindWait}</p> : null}
          </div> : null}
          <div className="border-b px-2 py-1.5">
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-muted-foreground">{copy.paperTrading.contextPrice}</p>
            <p className="font-mono text-sm font-semibold text-slate-900 dark:text-foreground">{formatPriceForTick(contextMenu.price, priceTickSize)}</p>
          </div>
          {!paperSnapshot ? (
            <div className="space-y-2 p-2">
              <p className="text-xs leading-5 text-slate-600 dark:text-secondary-text">{copy.paperTrading.contextNoAccount}</p>
              <Button type="button" size="sm" className="w-full" onClick={() => { setContextMenu(null); onOpenPaperAccount(); }}>{copy.paperTrading.openAccountSettings}</Button>
            </div>
          ) : !latest || currentPrice === null ? (
            <div className="flex gap-2 p-2 text-xs leading-5 text-amber-800 dark:text-warning"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />{copy.paperTrading.contextNoBar}</div>
          ) : contextEntryOrderTypes ? (
            <fieldset disabled={entryCheckOpen || paperBusy} className="space-y-0.5 pt-1">
              {contextEntryOrderTypes.buy === "LIMIT" ? <button type="button" role="menuitem" data-testid="context-buy-limit" className="flex w-full items-center rounded-md px-2 py-2 text-left text-sm font-medium text-blue-700 dark:text-link hover:bg-blue-50 dark:hover:bg-info-background" onClick={() => createDraft("BUY", "LIMIT")}>{copy.paperTrading.buyLimit}</button> : null}
              {contextEntryOrderTypes.sell === "LIMIT" ? <button type="button" role="menuitem" data-testid="context-sell-limit" className="flex w-full items-center rounded-md px-2 py-2 text-left text-sm font-medium text-orange-700 dark:text-warning hover:bg-orange-50 dark:hover:bg-warning-background" onClick={() => createDraft("SELL", "LIMIT")}>{copy.paperTrading.sellLimit}</button> : null}
              {contextEntryOrderTypes.sell === "STOP" ? <button type="button" role="menuitem" data-testid="context-sell-stop" className="flex w-full items-center rounded-md px-2 py-2 text-left text-sm font-medium text-red-700 dark:text-negative hover:bg-red-50 dark:hover:bg-negative-background" onClick={() => createDraft("SELL", "STOP")}>{copy.paperTrading.sellStop}</button> : null}
              {contextEntryOrderTypes.buy === "STOP" ? <button type="button" role="menuitem" data-testid="context-buy-stop" className="flex w-full items-center rounded-md px-2 py-2 text-left text-sm font-medium text-blue-700 dark:text-link hover:bg-blue-50 dark:hover:bg-info-background" onClick={() => createDraft("BUY", "STOP")}>{copy.paperTrading.buyStop}</button> : null}
            </fieldset>
          ) : null}
          </> : null}
        </div>
      ) : null}

      {draft && paperSnapshot ? (
        <div
          ref={orderTicketRef}
          data-order-ticket
          data-testid="risk-order-ticket"
          className={`absolute z-30 w-[292px] rounded-xl border border-slate-200 dark:border-border bg-white/95 dark:bg-card/95 shadow-xl backdrop-blur ${orderTicketPosition ? "" : "right-16 top-3"}`}
          style={orderTicketPosition ? { left: orderTicketPosition.x, top: orderTicketPosition.y } : undefined}
        >
          <div
            className="flex touch-none select-none items-start gap-2 border-b px-3 py-2.5 cursor-move"
            title={copy.paperTrading.dragOrderTicket}
            onPointerDown={(event) => {
              if (event.button !== 0 || (event.target as HTMLElement).closest("button,input")) return;
              const ticket = orderTicketRef.current;
              if (!ticket) return;
              const rect = ticket.getBoundingClientRect();
              orderTicketDragRef.current = {
                pointerId: event.pointerId,
                offsetX: event.clientX - rect.left,
                offsetY: event.clientY - rect.top,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
              event.preventDefault();
            }}
            onPointerMove={(event) => {
              const drag = orderTicketDragRef.current;
              const interaction = interactionRef.current;
              const ticket = orderTicketRef.current;
              if (!drag || drag.pointerId !== event.pointerId || !interaction || !ticket) return;
              const interactionRect = interaction.getBoundingClientRect();
              const ticketRect = ticket.getBoundingClientRect();
              setOrderTicketPosition({
                x: Math.min(Math.max(8, event.clientX - interactionRect.left - drag.offsetX), Math.max(8, interactionRect.width - ticketRect.width - 8)),
                y: Math.min(Math.max(8, event.clientY - interactionRect.top - drag.offsetY), Math.max(8, interactionRect.height - ticketRect.height - 8)),
              });
            }}
            onPointerUp={(event) => {
              if (orderTicketDragRef.current?.pointerId !== event.pointerId) return;
              orderTicketDragRef.current = null;
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => { orderTicketDragRef.current = null; }}
          >
            <GripHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${draft.side === "BUY" ? "bg-blue-100 dark:bg-info-background text-blue-700 dark:text-link" : "bg-orange-100 dark:bg-warning-background text-orange-700 dark:text-warning"}`}>{draft.side === "BUY" ? copy.paperTrading.buy : copy.paperTrading.sell}</span>
                <span className="text-sm font-semibold text-slate-950 dark:text-foreground">{copy.paperTrading.draftTitle}</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-muted-foreground">{copy.paperTrading.draftDescription}</p>
            </div>
            <Button type="button" variant="ghost" size="icon" disabled={entryCheckOpen || paperBusy} className="-mr-1 -mt-1 h-7 w-7 shrink-0 cursor-pointer" aria-label={copy.paperTrading.cancelDraft} onClick={() => { setDraft(null); setDraftError(null); setOrderTicketPosition(null); }}><X className="h-4 w-4" /></Button>
          </div>
          <fieldset disabled={entryCheckOpen || paperBusy} className="space-y-3 p-3">
            <div className="grid grid-cols-3 gap-2">
              <div><Label htmlFor="draft-entry" className="text-[10px] text-blue-700 dark:text-link">ENTRY · {orderTypeLabel(draft.type)}</Label><Input id="draft-entry" data-testid="draft-entry" type="number" step={priceTickSize} className="mt-1 h-8 px-2 font-mono text-xs" value={draft.entryPrice} onChange={(event) => setDraftPrice("entryPrice", Number(event.target.value))} /></div>
              <div><Label htmlFor="draft-sl" className="text-[10px] text-red-700 dark:text-negative">SL</Label><Input id="draft-sl" data-testid="draft-sl" type="number" step={priceTickSize} className="mt-1 h-8 px-2 font-mono text-xs" value={draft.stopLoss} onChange={(event) => setDraftPrice("stopLoss", Number(event.target.value))} /></div>
              <div><Label htmlFor="draft-tp" className="text-[10px] text-emerald-700 dark:text-positive">TP</Label><Input id="draft-tp" data-testid="draft-tp" type="number" step={priceTickSize} className="mt-1 h-8 px-2 font-mono text-xs" value={draft.takeProfit} onChange={(event) => setDraftPrice("takeProfit", Number(event.target.value))} /></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><div className="flex items-center gap-1"><Label htmlFor="draft-risk" className="text-[11px]">{copy.paperTrading.fixedRiskAmount}</Label><Button type="button" variant="ghost" size="icon" className="h-5 w-5" aria-label={copy.paperTrading.riskDefaultsTitle} title={copy.paperTrading.riskDefaultsTitle} onClick={() => setRiskSettingsOpen(true)}><Settings className="h-3 w-3" aria-hidden="true" /></Button></div><Input id="draft-risk" data-testid="draft-risk" type="number" min="0.01" step="any" className="mt-1 h-8" value={draft.riskAmount} onChange={(event) => { setDraft((current) => current ? { ...current, riskAmount: Number(event.target.value) } : current); setDraftError(null); setDefaultSaved(false); }} /></div>
              <div><Label htmlFor="draft-target-r" className="text-[11px]">{copy.paperTrading.targetR}</Label><Input id="draft-target-r" data-testid="draft-target-r" type="number" min="0.01" step="0.1" className="mt-1 h-8" value={draft.targetR} onChange={(event) => { setTargetR(Number(event.target.value)); setDefaultSaved(false); }} /></div>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className={`inline-flex items-center gap-1 ${draft.tpMode === "LINKED" ? "text-blue-700 dark:text-link" : "text-slate-500 dark:text-muted-foreground"}`}><Link2 className="h-3 w-3" />{draft.tpMode === "LINKED" ? copy.paperTrading.linkedTarget : copy.paperTrading.freeTarget}</span>
              <div className="flex items-center gap-1">
                {draft.tpMode === "FREE" ? <button type="button" className="font-medium text-blue-700 dark:text-link hover:underline" onClick={() => setTargetR(draft.targetR)}>{copy.paperTrading.restoreTargetR}</button> : null}
                <button type="button" className="font-medium text-slate-500 dark:text-muted-foreground hover:text-slate-900 dark:hover:text-foreground" title={copy.paperTrading.riskSaveFixedHint} onClick={saveDefaults}>{defaultSaved ? copy.paperTrading.defaultSaved : copy.paperTrading.saveAsDefault}</button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-slate-50 dark:bg-muted p-2.5 text-xs">
              <span className="text-slate-500 dark:text-muted-foreground">{copy.paperTrading.estimatedQuantity}</span><strong data-testid="draft-quantity" className="text-right font-mono font-semibold text-slate-900 dark:text-foreground">{draftSizing?.ok ? number(draftSizing.value.quantity) : "—"}</strong>
              <span className="text-slate-500 dark:text-muted-foreground">{copy.paperTrading.estimatedLoss}</span><strong className="text-right font-medium text-red-700 dark:text-negative">{draftSizing?.ok ? `-${money(draftSizing.value.projectedLoss, paperSnapshot.session.currency)}` : "—"}</strong>
              <span className="text-slate-500 dark:text-muted-foreground">{copy.paperTrading.estimatedProfit}</span><strong className="text-right font-medium text-emerald-700 dark:text-positive">{draftSizing?.ok && draftSizing.value.projectedProfit !== null ? `+${money(draftSizing.value.projectedProfit, paperSnapshot.session.currency)}` : "—"}</strong>
              <span className="text-slate-500 dark:text-muted-foreground">{copy.paperTrading.netRewardRisk}</span><strong data-testid="draft-ratio" className="text-right font-mono font-semibold text-slate-900 dark:text-foreground">{draftSizing?.ok && draftSizing.value.rewardRiskRatio !== null ? `${draftSizing.value.rewardRiskRatio.toFixed(2)}R` : "—"}</strong>
            </div>
            {!draftSizing?.ok ? <p className="text-xs text-red-600 dark:text-negative">{draftSizing ? sizingErrorText(draftSizing.error) : copy.paperTrading.invalidPrice}</p> : null}
            {draftError || paperError ? <p className="text-xs text-red-600 dark:text-negative">{draftError ?? paperError}</p> : null}
            <div className="grid grid-cols-[1fr_1.6fr] gap-2">
              <Button type="button" variant="outline" size="sm" disabled={paperBusy} onClick={() => { setDraft(null); setDraftError(null); setOrderTicketPosition(null); }}>{copy.paperTrading.cancelDraft}</Button>
              <Button type="button" size="sm" data-testid="confirm-risk-order" disabled={paperBusy || !draftSizing?.ok} onClick={() => void submitDraft()}>{paperBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{paperBusy ? copy.paperTrading.submitting : paperSnapshot.session.trainingGate?.active && !isClosingOrder(paperSnapshot.session.netQuantity, draft.side, draftSizing?.ok ? draftSizing.value.quantity : 0) ? copy.trainingGate.entryAction(paperSnapshot.session.trainingGate.activeMode ?? "CHECKLIST") : copy.paperTrading.confirmDraft}</Button>
            </div>
          </fieldset>
        </div>
      ) : null}
      {riskSettingsOpen && draft && paperSnapshot ? <RiskDefaultsDialog preferences={riskPreferences} balance={riskBalance} currency={paperSnapshot.session.currency} onClose={() => setRiskSettingsOpen(false)} onSave={saveRiskSettings} /> : null}
    </div>
  );
}
