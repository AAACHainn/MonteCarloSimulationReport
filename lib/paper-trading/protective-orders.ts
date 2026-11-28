import type { PaperOrderData, PaperOrderType, PaperSessionSnapshot, PaperSessionState } from "./types";
import { isValidBracket } from "./risk-sizing";

export type ProtectiveQuantityMode = "ALL" | "FIXED";
export type PartialExitInput = { sourceOrderId: string; price: number; quantity: number };
export const PROTECTIVE_PRICE_FIELDS = ["takeProfit", "stopLoss"] as const;
export type ProtectivePriceField = typeof PROTECTIVE_PRICE_FIELDS[number];
export type PositionProtectionInput = { field: ProtectivePriceField; price: number; expectedVersion: number };

export function positionProtectionKey({ session, recentTrades }: PaperSessionSnapshot) {
  const openTrade = recentTrades.find(trade => trade.status === "OPEN");
  // Reversals can share a cycle key, but start their own open trade.
  return JSON.stringify([session.id, session.activeCycleKey ?? null, Math.sign(session.netQuantity), openTrade?.id ?? null]);
}

export const protectionOrderType = (field: ProtectivePriceField) => field === "stopLoss" ? "STOP" as const : "LIMIT" as const;

export function canAttachPositionProtection(
  { netQuantity, averageEntryPrice }: Pick<PaperSessionState, "netQuantity" | "averageEntryPrice">,
  activeOrders: ReadonlyArray<{ isProtective: boolean; side: string; type: string }>,
  field: ProtectivePriceField,
) {
  const side = netQuantity > 0 ? "SELL" : "BUY";
  return Math.abs(netQuantity) > 1e-12 && averageEntryPrice !== null
    && !activeOrders.some(order => order.isProtective && order.side === side && order.type === protectionOrderType(field));
}

export function canAttachPendingProtection(
  order: Pick<PaperOrderData, "price" | "stopLoss" | "takeProfit" | "reduceOnly" | "isProtective"> & { status: string; type: string },
  field: ProtectivePriceField,
) {
  return order.status === "PENDING" && order.type !== "MARKET" && order.price !== null
    && !order.isProtective && !order.reduceOnly && order[field] === null;
}

export function isValidPendingProtectionPrice(order: PaperOrderData, field: ProtectivePriceField, price: number) {
  return order.price !== null && canAttachPendingProtection(order, field) && isValidBracket(
    order.side, order.price, field === "stopLoss" ? price : order.stopLoss, field === "takeProfit" ? price : order.takeProfit,
  );
}

/** Generated brackets have an OCO group and cover the remaining net position.
 * Ungrouped protective orders are independent, fixed-quantity exits. This uses
 * the existing order contract; it does not attach an exit to a particular FIFO lot.
 */
export function protectiveQuantityMode(order: Pick<PaperOrderData, "ocoGroupId">): ProtectiveQuantityMode {
  return order.ocoGroupId === null ? "FIXED" : "ALL";
}

export function estimateProtectiveExit(
  order: Pick<PaperOrderData, "side" | "quantity" | "ocoGroupId">,
  { netQuantity, averageEntryPrice }: Pick<PaperSessionState, "netQuantity" | "averageEntryPrice">,
  exitPrice: number,
) {
  const compatible = netQuantity > 0 ? order.side === "SELL" : netQuantity < 0 && order.side === "BUY";
  const remaining = Math.abs(netQuantity);
  const requested = protectiveQuantityMode(order) === "ALL" ? remaining : order.quantity;
  const quantity = compatible ? Math.min(remaining, requested) : 0;
  if (quantity <= 1e-12 || averageEntryPrice === null) return { quantity, difference: null, pnl: null };
  const priceChange = exitPrice - averageEntryPrice;
  return { quantity, difference: Math.abs(priceChange), pnl: priceChange * quantity * Math.sign(netQuantity) };
}

export function isValidProtectivePrice(netQuantity: number, type: PaperOrderType, price: number, currentPrice: number) {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(currentPrice) || !Number.isFinite(netQuantity) || Math.abs(netQuantity) <= 1e-12) return false;
  if (type !== "LIMIT" && type !== "STOP") return false;
  return type === "STOP"
    ? netQuantity > 0 ? price < currentPrice : price > currentPrice
    : netQuantity > 0 ? price > currentPrice : price < currentPrice;
}

export function protectiveOrderLabel(order: Pick<PaperOrderData, "id" | "type">) {
  const prefix = order.type === "STOP" ? "SL" : "TP";
  const match = order.id.match(/(?:^|::)partial_(tp|sl)_(\d+)_/);
  return match ? prefix + match[2] : prefix;
}

export function nextPartialExitNumber(orders: Array<{ id: string }>) {
  return orders.reduce((max, order) => {
    const match = order.id.match(/(?:^|::)partial_(?:tp|sl)_(\d+)_/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
}

export function defaultPartialExitQuantity(netQuantity: number) {
  return Math.abs(netQuantity) / 2;
}
