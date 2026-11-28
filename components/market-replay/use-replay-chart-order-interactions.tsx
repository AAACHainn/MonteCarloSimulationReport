"use client";

import { useEffect, useRef } from "react";
import type { IPriceLine } from "lightweight-charts";
import { snapPriceToTick } from "@/lib/market-replay/price-ticks";
import { AbrTooltipState, LineTarget, abrValueAt, bracketPriceLineTitle, type ProtectiveEditContext } from "./replay-chart-shared";
import type { useReplayChartCore } from "./use-replay-chart-core";
import type { useReplayChartSetup } from "./use-replay-chart-setup";

type LineDrag = {
  target: LineTarget;
  line?: IPriceLine;
  scope: string;
  pointerId: number;
  moved: boolean;
  ready?: Promise<ProtectiveEditContext | null>;
  originalPrice: number;
  previewPrice: number;
  originalTitle: string | undefined;
  originalLabel: string | undefined;
  startY: number;
  originalCoordinate: number;
};

export function useReplayChartOrderInteractions(core: ReturnType<typeof useReplayChartCore>, setup: ReturnType<typeof useReplayChartSetup>) {
  const orderPreviews = useRef(new WeakMap<IPriceLine, LineDrag>());
  const editingDrag = useRef<LineDrag | null>(null);
  const current = useRef(core);
  current.current = core;
  const {
    containerRef, interactionRef, chartRef, candleRef, priceLinesRef, lineTargetsRef,
    barsRef, measurementArmedRef, drawingToolRef, setContextMenu, setAbrTooltip, measurementRef,
    drawingDraftRef, drawingPreviewRef, setDraft, setLineActions, warmupBarsRef, abrLengthRef,
    onOrderPriceChangeRef, syncLineActionCoordinates, setChartCursor, priceTickSize, abrEnabled, paperBusy,
    entryCheckOpen, readOnly, observeTrades, lineActionsRef, visibilityScope,
  } = core;
  const {
    moveDraftLine,
  } = setup;
  useEffect(() => {
    const container = containerRef.current;
    const interaction = interactionRef.current;
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!container || !interaction || !chart || !series) {
      setAbrTooltip(null);
      return;
    }

    const LONG_PRESS_MS = 350;
    const MOVE_TOLERANCE_PX = 6;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pointerId: number | null = null;
    let tracking = false;
    let start = { x: 0, y: 0 };
    let latestPointer = { x: 0, y: 0 };

    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const tooltipAt = (clientX: number, clientY: number): AbrTooltipState | null => {
      const currentBars = barsRef.current;
      const rect = container.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const paneWidth = chart.timeScale().width();
      const paneHeight = chart.panes()[0]?.getHeight() ?? 0;
      if (!currentBars.length || x < 0 || x > paneWidth || y < 0 || y > paneHeight) return null;
      const logical = chart.timeScale().coordinateToLogical(x as never);
      if (logical === null) return null;
      const index = Math.round(Number(logical));
      const bar = currentBars[index];
      if (!bar) return null;
      const tooltipWidth = 196;
      const tooltipHeight = abrEnabled ? 204 : 178;
      const preferredLeft = x + 14;
      const left = preferredLeft + tooltipWidth <= paneWidth - 8
        ? preferredLeft
        : Math.max(8, x - tooltipWidth - 14);
      const top = Math.max(8, Math.min(y + 12, Math.max(8, paneHeight - tooltipHeight - 8)));
      return {
        left,
        top,
        bar,
        value: abrEnabled ? abrValueAt(warmupBarsRef.current, barsRef.current, index, abrLengthRef.current) : null,
      };
    };
    const showAt = (clientX: number, clientY: number) => {
      setAbrTooltip(tooltipAt(clientX, clientY));
    };
    const nearOrderLine = (clientY: number) => {
      const y = clientY - container.getBoundingClientRect().top;
      return [...lineTargetsRef.current.values()].some((target) => {
        const coordinate = series.priceToCoordinate(target.price);
        return coordinate !== null && Math.abs(Number(coordinate) - y) <= 8;
      });
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || !interaction.contains(event.target as Node)) return;
      if (drawingToolRef.current || drawingDraftRef.current || drawingPreviewRef.current
        || measurementArmedRef.current || measurementRef.current) return;
      const target = event.target as HTMLElement;
      if (target.closest("button,input,textarea,[data-text-editor],[data-context-menu],[data-order-ticket],[data-line-action]") || nearOrderLine(event.clientY)) return;
      pointerId = event.pointerId;
      start = { x: event.clientX, y: event.clientY };
      latestPointer = start;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        if (pointerId === null) return;
        tracking = true;
        chart.applyOptions({ handleScroll: false });
        setContextMenu(null);
        showAt(latestPointer.x, latestPointer.y);
      }, LONG_PRESS_MS);
    };
    const move = (event: PointerEvent) => {
      if (pointerId !== event.pointerId) return;
      latestPointer = { x: event.clientX, y: event.clientY };
      if (!tracking) {
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_TOLERANCE_PX) {
          clearTimer();
          pointerId = null;
        }
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      showAt(event.clientX, event.clientY);
    };
    const finish = (event?: PointerEvent) => {
      if (event && pointerId !== event.pointerId) return;
      clearTimer();
      pointerId = null;
      if (!tracking) return;
      tracking = false;
      setAbrTooltip(null);
      chart.applyOptions({ handleScroll: true });
    };
    const blur = () => finish();

    interaction.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish, true);
    window.addEventListener("blur", blur);
    return () => {
      interaction.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
      window.removeEventListener("blur", blur);
      clearTimer();
      if (tracking) chart.applyOptions({ handleScroll: true });
      setAbrTooltip(null);
    };
  }, [abrEnabled, priceTickSize, abrLengthRef, barsRef, candleRef, chartRef, containerRef, drawingDraftRef, drawingPreviewRef, drawingToolRef, interactionRef, lineTargetsRef, measurementArmedRef, measurementRef, setAbrTooltip, setContextMenu, warmupBarsRef]);

  useEffect(() => {
    const container = containerRef.current; const interaction = interactionRef.current; const series = candleRef.current;
    if (!container || !interaction || !series) return;
    let dragging: LineDrag | null = null;
    let disposed = false;
    const nearestLine = (y: number) => [...lineTargetsRef.current.values()]
      .filter((target) => target.kind !== "draft" || (!entryCheckOpen && !paperBusy))
      .map((target) => ({ target, coordinate: series.priceToCoordinate(target.price) }))
      .filter((item) => item.coordinate !== null)
      .sort((a, b) => Math.abs(Number(a.coordinate) - y) - Math.abs(Number(b.coordinate) - y))[0];
    const down = (event: PointerEvent) => {
      if (readOnly || observeTrades || paperBusy || dragging || editingDrag.current || event.button !== 0 || event.shiftKey || measurementArmedRef.current || drawingToolRef.current || drawingDraftRef.current || drawingPreviewRef.current) return;
      if ((event.target as HTMLElement | null)?.closest("button,input,textarea,[data-text-editor],[data-context-menu]")) return;
      const y = event.clientY - container.getBoundingClientRect().top;
      const dragKey = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-line-drag-key]")?.dataset.lineDragKey;
      const directTarget = dragKey ? lineTargetsRef.current.get(dragKey) : undefined;
      if (directTarget?.kind === "draft" && (entryCheckOpen || paperBusy)) return;
      const candidate = directTarget ? { target: directTarget, coordinate: series.priceToCoordinate(directTarget.price) } : nearestLine(y);
      if (!candidate || candidate.coordinate === null || (!directTarget && Math.abs(Number(candidate.coordinate) - y) > 8)) return;
      event.preventDefault(); setChartCursor("ns-resize"); setContextMenu(null);
      const line = priceLinesRef.current.get(candidate.target.key);
      const previousPreview = line && orderPreviews.current.get(line);
      const hasPreview = previousPreview?.target === candidate.target;
      dragging = { target: candidate.target, originalPrice: candidate.target.price, previewPrice: candidate.target.price,
        line, scope: visibilityScope, pointerId: event.pointerId, moved: false,
        originalTitle: hasPreview ? previousPreview.originalTitle : line?.options().title,
        originalLabel: hasPreview ? previousPreview.originalLabel : lineActionsRef.current.find(action => action.key === candidate.target.key)?.label,
        startY: event.clientY, originalCoordinate: Number(candidate.coordinate) };
      interaction.setPointerCapture(event.pointerId);
    };
    const rebindOrderTarget = (value: LineDrag) => {
      const target = lineTargetsRef.current.get(value.target.key);
      if (value.scope !== current.current.visibilityScope || target?.kind !== "order" || target.orderId !== value.target.orderId
        || target.field !== value.target.field || target.price !== value.originalPrice || !value.line
        || priceLinesRef.current.get(target.key) !== value.line) return null;

      // Snapshots rebuild target objects and can refresh the line's quantity and R labels.
      if (target !== value.target) {
        const options = value.line.options();
        if (options.price === target.price) value.originalTitle = options.title;
        const action = lineActionsRef.current.find(action => action.key === target.key && action.price === target.price);
        if (action) value.originalLabel = action.label;
        value.target = target;
      }
      return target;
    };
    const previewOrder = (value: LineDrag, clientY: number) => {
      const target = rebindOrderTarget(value);
      const anchor = target && series.priceToCoordinate(target.price);
      if (!target || !value.line || anchor === null) return false;
      const coordinate = Number(anchor) + clientY - value.startY;
      const price = snapPriceToTick(Number(series.coordinateToPrice(coordinate as never)), priceTickSize);
      if (!Number.isFinite(price) || price <= 0) return false;
      value.previewPrice = price;
      orderPreviews.current.set(value.line, value);
      const rLabel = target.rReference ? bracketPriceLineTitle(target.rReference, price, priceTickSize) : null;
      const quantityPrefix = value.originalLabel?.split(" · ")[0];
      const label = rLabel && quantityPrefix ? quantityPrefix + " · " + rLabel : rLabel;
      value.line.applyOptions({ price, ...(label ? { title: label } : {}) });
      setLineActions(actions => actions.map(action => action.key === target.key ? { ...action, price, y: coordinate, ...(label ? { label } : {}) } : action));
      return true;
    };
    const move = (event: PointerEvent) => {
      const y = event.clientY - container.getBoundingClientRect().top;
      const activeDrag = dragging;
      if (!activeDrag) {
        // The drawing tool owns the cursor until its placement is finished or cancelled.
        if (drawingToolRef.current || drawingDraftRef.current || drawingPreviewRef.current) return;
        if (event.shiftKey || measurementArmedRef.current) {
          setChartCursor("crosshair");
          return;
        }
        const candidate = nearestLine(y);
        setChartCursor(candidate && Math.abs(Number(candidate.coordinate) - y) <= 8 ? "ns-resize" : "");
        return;
      }
      if (event.pointerId !== activeDrag.pointerId || (!activeDrag.moved && Math.abs(event.clientY - activeDrag.startY) < 4)) return;
      activeDrag.moved = true;
      const target = activeDrag.target;
      if (target.kind === "draft") {
        const coordinate = activeDrag.originalCoordinate + event.clientY - activeDrag.startY;
        const price = snapPriceToTick(Number(series.coordinateToPrice(coordinate as never)), priceTickSize);
        if (!Number.isFinite(price) || price <= 0) return;
        const field = target.field;
        setDraft((current) => {
          if (!current) return current;
          return moveDraftLine(current, field, price);
        });
      } else {
        if (!rebindOrderTarget(activeDrag)) { cancel(); return; }
        const prepare = current.current.onPrepareProtectiveEdit;
        if (!activeDrag.ready && prepare) {
          editingDrag.current = activeDrag;
          current.current.setProtectiveEditing(true);
          activeDrag.ready = prepare().catch(() => null);
        }
        previewOrder(activeDrag, event.clientY);
      }
    };
    const restoreOrderLine = (value: LineDrag) => {
      if (!value.line || orderPreviews.current.get(value.line) !== value || !rebindOrderTarget(value)) return;
      const { target, originalPrice, originalTitle, originalLabel } = value;
      orderPreviews.current.delete(value.line);
      value.line.applyOptions({ price: originalPrice, title: originalTitle });
      const coordinate = series.priceToCoordinate(originalPrice);
      setLineActions(current => current.map(action => action.key === target.key
        ? { ...action, price: originalPrice, label: originalLabel ?? action.label, y: coordinate === null ? action.y : Number(coordinate) }
        : action));
    };
    const releaseEditing = (value: LineDrag) => {
      if (editingDrag.current !== value) return;
      editingDrag.current = null;
      current.current.setProtectiveEditing(false);
    };
    const finish = async (event: PointerEvent) => {
      if (!dragging || dragging.pointerId !== event.pointerId) return;
      const value = dragging; dragging = null; setChartCursor("");
      const { orderId, field } = value.target;
      const clientY = event.clientY;
      if (value.target.kind !== "order" || !orderId || field === "entryPrice" || !value.moved) return;
      try {
        let confirmedVersion: number | undefined;
        if (value.ready) {
          const edit = await value.ready;
          const order = edit?.snapshot.activeOrders.find(item => item.id === orderId);
          if (disposed || !order || order[field] !== value.originalPrice) { restoreOrderLine(value); return; }
          confirmedVersion = edit?.snapshot.session.version;
        }
        if (!previewOrder(value, clientY) || value.previewPrice === value.originalPrice) { restoreOrderLine(value); return; }
        const saved = await onOrderPriceChangeRef.current(orderId, { [field]: value.previewPrice }, confirmedVersion).catch(() => false);
        if (!saved) restoreOrderLine(value);
      } finally {
        releaseEditing(value);
      }
    };
    const cancel = () => {
      if (!dragging) return;
      if (dragging.target.kind === "order") restoreOrderLine(dragging);
      releaseEditing(dragging);
      dragging = null; setChartCursor(""); syncLineActionCoordinates();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dragging) {
        cancel();
      }
    };
    const leave = () => { if (!dragging) setChartCursor(measurementArmedRef.current || drawingToolRef.current ? "crosshair" : ""); };
    interaction.addEventListener("pointerdown", down); interaction.addEventListener("pointermove", move);
    interaction.addEventListener("pointerup", finish); interaction.addEventListener("pointercancel", cancel);
    interaction.addEventListener("pointerleave", leave); window.addEventListener("keydown", key);
    return () => {
      disposed = true;
      cancel();
      interaction.removeEventListener("pointerdown", down); interaction.removeEventListener("pointermove", move);
      interaction.removeEventListener("pointerup", finish); interaction.removeEventListener("pointercancel", cancel);
      interaction.removeEventListener("pointerleave", leave); window.removeEventListener("keydown", key);
      setChartCursor("");
    };
  }, [lineActionsRef, readOnly, observeTrades, entryCheckOpen, paperBusy, moveDraftLine, priceTickSize, setChartCursor, syncLineActionCoordinates, candleRef, containerRef, drawingDraftRef, drawingPreviewRef, drawingToolRef, interactionRef, lineTargetsRef, measurementArmedRef, onOrderPriceChangeRef, priceLinesRef, setContextMenu, setDraft, setLineActions, visibilityScope]);

}
