"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { copy } from "@/lib/i18n";
import { formatNumber } from "@/lib/format";
import { formatPriceForTick, snapPriceToTick } from "@/lib/market-replay/price-ticks";
import { canAttachPendingProtection, canAttachPositionProtection, defaultPartialExitQuantity, isValidPendingProtectionPrice, isValidProtectivePrice, protectionOrderType, protectiveOrderLabel, type ProtectivePriceField } from "@/lib/paper-trading/protective-orders";
import type { PaperOrderData, PaperSessionSnapshot } from "@/lib/paper-trading/types";
import type { OrderUpdate } from "./replay-chart-shared";
import type { useReplayChartCore } from "./use-replay-chart-core";

type Preview = { price: number; quantity: number; y: number; label: string; valid: boolean; stop: boolean };
type Selection = { order: PaperOrderData; creating: boolean; scope: string };
export type AttachmentSource = { kind: "pending"; orderId: string; field: ProtectivePriceField }
  | { kind: "position"; version: number; field: ProtectivePriceField };
type ExitSource = string | AttachmentSource;
type ChartCore = ReturnType<typeof useReplayChartCore>;
type Drag = {
  pointerId: number; element: HTMLElement; source: ExitSource; scope: string; startY: number; moved: boolean;
  price: number; quantity: number; valid: boolean; ready: Promise<PaperSessionSnapshot | null>;
};

function resolveExit(snapshot: PaperSessionSnapshot | null, source: ExitSource, currentPrice: number | null) {
  if (!snapshot) return null;
  const { session, activeOrders } = snapshot;
  const validPositionPrice = (type: PaperOrderData["type"], price: number) => currentPrice !== null
    && isValidProtectivePrice(session.netQuantity, type, price, currentPrice);

  if (typeof source === "string") {
    const order = activeOrders.find(item => item.id === source && item.isProtective);
    if (!order) return null;
    return { order, label: protectiveOrderLabel(order), stop: order.type === "STOP",
      quantity: defaultPartialExitQuantity(session.netQuantity), validPrice: (price: number) => validPositionPrice(order.type, price) };
  }
  const type = protectionOrderType(source.field);
  const stop = type === "STOP";
  const label = stop ? "SL" : "TP";
  if (source.kind === "position") {
    if (session.version !== source.version || !canAttachPositionProtection(session, activeOrders, source.field)) return null;
    return { label, stop, quantity: Math.abs(session.netQuantity), validPrice: (price: number) => validPositionPrice(type, price) };
  }
  const order = activeOrders.find(item => item.id === source.orderId && canAttachPendingProtection(item, source.field));
  if (!order) return null;
  return { label, stop, quantity: order.quantity, validPrice: (price: number) => isValidPendingProtectionPrice(order, source.field, price) };
}

function saveAttachedProtection(core: ChartCore, source: AttachmentSource, price: number) {
  return source.kind === "pending"
    ? core.onOrderPriceChangeRef.current(source.orderId, { [source.field]: price, attachProtection: source.field })
    : core.onAttachPositionProtection?.({ field: source.field, price, expectedVersion: source.version });
}

export function useProtectiveExitControls(core: ChartCore) {
  const current = useRef(core);
  current.current = core;
  const drag = useRef<Drag | null>(null);
  const mounted = useRef(true);
  const opening = useRef(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [attachment, setAttachment] = useState<{ source: AttachmentSource; scope: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  function setNotice(message: string | null, error = false) { setFeedback(message === null ? null : { message, error }); }

  const clearDrag = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    if (active.element.hasPointerCapture?.(active.pointerId)) active.element.releasePointerCapture(active.pointerId);
    setPreview(null);
    current.current.setProtectiveEditing(false);
  }, []);
  function close() { setSelection(null); setAttachment(null); current.current.setProtectiveEditing(false); }

  useEffect(() => {
    mounted.current = true;
    const cancel = (event: KeyboardEvent) => { if (event.key === "Escape" && drag.current) { event.preventDefault(); clearDrag(); } };
    const blur = () => { if (drag.current) clearDrag(); };
    window.addEventListener("keydown", cancel); window.addEventListener("blur", blur);
    return () => { mounted.current = false; drag.current = null; window.removeEventListener("keydown", cancel); window.removeEventListener("blur", blur); };
  }, [clearDrag]);
  useEffect(() => {
    clearDrag(); setSelection(null); setAttachment(null); setNotice(null);
    current.current.setProtectiveEditing(false);
  }, [core.visibilityScope, clearDrag]);

  async function prepare() {
    const c = current.current;
    return c.onPrepareProtectiveEdit ? c.onPrepareProtectiveEdit() : c.paperSnapshot;
  }

  async function openSettings(source: ExitSource, prepared?: Promise<PaperSessionSnapshot | null>) {
    const c = current.current;
    if (c.readOnly || c.paperBusy || c.entryCheckOpen || c.draft || opening.current || drag.current) return;
    opening.current = true;
    const scope = c.visibilityScope;
    c.setProtectiveEditing(true); setNotice(null);
    try {
      const snapshot = await (prepared ?? prepare());
      if (!mounted.current || current.current.visibilityScope !== scope) return;
      const exit = resolveExit(snapshot, source, current.current.currentPrice);
      if (!exit) {
        setNotice(typeof source === "string" ? copy.paperTrading.exitOrderUnavailable : copy.paperTrading.attachProtectionUnavailable, true);
        c.setProtectiveEditing(false); return;
      }
      if (exit.order) setSelection({ order: exit.order, creating: false, scope });
      else if (typeof source !== "string") setAttachment({ source, scope });
    } catch { if (mounted.current) { setNotice(copy.paperTrading.exitReadyFailed, true); c.setProtectiveEditing(false); } }
    finally { opening.current = false; }
  }

  function begin(event: ReactPointerEvent<HTMLElement>, source: ExitSource) {
    const c = current.current;
    if (event.button !== 0 || c.readOnly || c.paperBusy || c.entryCheckOpen || c.draft || opening.current || drag.current
      || (typeof source === "string" ? !c.onCreatePartialExit : source.kind === "position" && !c.onAttachPositionProtection)) return;
    const exit = resolveExit(c.paperSnapshot, source, c.currentPrice);
    if (!exit) return;
    event.preventDefault(); event.stopPropagation();
    c.setContextMenu(null); c.setProtectiveEditing(true); setNotice(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    const ready = prepare().catch(() => null);
    drag.current = { pointerId: event.pointerId, element: event.currentTarget, source, scope: c.visibilityScope,
      startY: event.clientY, moved: false, valid: false, price: NaN, quantity: exit.quantity, ready };
    const started = drag.current;
    void ready.then(snapshot => {
      if (!snapshot || !mounted.current || drag.current !== started) return;
      const confirmedExit = resolveExit(snapshot, source, current.current.currentPrice);
      started.quantity = confirmedExit?.quantity ?? started.quantity;
      setPreview(value => value ? { ...value, quantity: started.quantity, valid: value.valid && Boolean(confirmedExit?.validPrice(value.price)),
        label: copy.paperTrading.exitPreview(exit.label, formatNumber(started.quantity), formatPriceForTick(value.price, c.priceTickSize)) } : value);
    });
  }

  function move(event: ReactPointerEvent<HTMLElement>) {
    const active = drag.current, c = current.current;
    if (!active || active.pointerId !== event.pointerId || active.scope !== c.visibilityScope) return;
    event.preventDefault(); event.stopPropagation();
    const rect = c.containerRef.current?.getBoundingClientRect();
    const series = c.candleRef.current;
    if (!rect || !series) return;
    active.moved ||= Math.abs(event.clientY - active.startY) >= 6;
    if (!active.moved) return;
    const y = event.clientY - rect.top;
    const raw = series.coordinateToPrice(y as never);
    const price = raw === null ? NaN : snapPriceToTick(Number(raw), c.priceTickSize);
    const exit = resolveExit(c.paperSnapshot, active.source, c.currentPrice);
    active.price = price;
    const inside = event.clientX >= rect.left && event.clientX <= rect.right
      && y >= 0 && y <= (c.chartRef.current?.panes()[0]?.getHeight() ?? rect.height);
    const valid = inside && Boolean(exit?.validPrice(price));
    active.valid = valid;
    setPreview({ price, quantity: active.quantity, y: Math.max(0, Math.min(rect.height, y)), valid,
      stop: Boolean(exit?.stop), label: copy.paperTrading.exitPreview(exit?.label ?? "", formatNumber(active.quantity), formatPriceForTick(price, c.priceTickSize)) });
  }

  async function end(event: ReactPointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    move(event);
    const moved = active.moved;
    clearDrag();
    if (!moved) { await openSettings(active.source, active.ready); return; }
    opening.current = true;
    current.current.setProtectiveEditing(true);
    try {
      const snapshot = await active.ready;
      const c = current.current;
      if (!mounted.current || active.scope !== c.visibilityScope) return;
      const exit = resolveExit(snapshot, active.source, c.currentPrice);
      if (!snapshot) { setNotice(copy.paperTrading.exitReadyFailed, true); return; }
      if (!exit) {
        setNotice(typeof active.source === "string" ? copy.paperTrading.exitOrderUnavailable : copy.paperTrading.attachProtectionUnavailable, true);
        return;
      }
      if (!active.valid || !exit.validPrice(active.price)) {
        setNotice(copy.paperTrading.invalidBracket, true); return;
      }
      const saved = typeof active.source === "string"
        ? await c.onCreatePartialExit?.({ sourceOrderId: active.source, price: active.price, quantity: exit.quantity })
        : await saveAttachedProtection(c, active.source, active.price);
      if (!saved && mounted.current && active.scope === current.current.visibilityScope) setNotice(copy.paperTrading.requestFailed, true);
    } catch {
      if (mounted.current && active.scope === current.current.visibilityScope) setNotice(copy.paperTrading.requestFailed, true);
    } finally {
      opening.current = false;
      if (mounted.current && active.scope === current.current.visibilityScope) current.current.setProtectiveEditing(false);
    }
  }

  const visibleSelection = selection?.scope === core.visibilityScope ? selection : null;
  const selectedOrder = visibleSelection ? core.paperSnapshot?.activeOrders.find((order) => order.id === visibleSelection.order.id) : null;
  const visibleAttachment = attachment?.scope === core.visibilityScope ? attachment : null;
  const attachmentExit = visibleAttachment ? resolveExit(core.paperSnapshot, visibleAttachment.source, core.currentPrice) : null;

  async function saveAttachment(price: number) {
    const c = current.current;
    if (!visibleAttachment || visibleAttachment.scope !== c.visibilityScope) return false;
    const exit = resolveExit(c.paperSnapshot, visibleAttachment.source, c.currentPrice);
    if (!exit?.validPrice(price)) return false;
    return Boolean(await saveAttachedProtection(c, visibleAttachment.source, price));
  }

  async function save(update: OrderUpdate) {
    const c = current.current;
    if (!visibleSelection || visibleSelection.scope !== c.visibilityScope || !selectedOrder) return false;
    const saved = visibleSelection.creating
      ? await c.onCreatePartialExit?.({ sourceOrderId: selectedOrder.id, price: Number(update.price), quantity: Number(update.quantity) })
      : await c.onOrderPriceChangeRef.current(selectedOrder.id, update);
    return Boolean(saved);
  }

  return { selection: visibleSelection, selectedOrder, attachment: visibleAttachment, attachmentExit, preview, notice: feedback?.message ?? null, noticeError: feedback?.error ?? false, openSettings, begin, move, end, cancel: clearDrag, close, save, saveAttachment,
    add: () => { if (visibleSelection && selectedOrder) setSelection({ ...visibleSelection, order: selectedOrder, creating: true }); } };
}
