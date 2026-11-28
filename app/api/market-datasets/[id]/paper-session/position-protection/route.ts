import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { copy } from "@/lib/i18n";
import { isPriceOnTick } from "@/lib/market-replay/price-ticks";
import { orderCreateData } from "@/lib/paper-trading/persist";
import { canAttachPositionProtection, isValidProtectivePrice, protectionOrderType } from "@/lib/paper-trading/protective-orders";
import { getPaperSessionSnapshot, serializePaperOrder } from "@/lib/paper-trading/serialize";
import type { PaperOrderData } from "@/lib/paper-trading/types";
import { assertPropTradingAvailable, observePropOperation } from "@/lib/prop-practice/service";
import { accountWhere, assertReplayWritable, markReplayMutation, progressWhere, withReplaySessionRoute } from "@/lib/replay-sessions/scope";
import { recordReplayCommand } from "@/lib/replay-sessions/service";
import { sqliteWriteTransaction } from "@/lib/sqlite-write";
import { MAX_ACTIVE_PROTECTIVE_ORDERS, paperPositionProtectionSchema } from "@/lib/validations";

async function handlePOST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = paperPositionProtectionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: copy.paperTrading.invalidBracket }, { status: 400 });
  const { field, price, expectedVersion } = parsed.data;
  const result = await sqliteWriteTransaction(prisma, async (tx) => {
    await assertReplayWritable(tx);
    await assertPropTradingAvailable(tx);
    const session = await tx.paperTradingSession.findFirst({ where: accountWhere(id) });
    if (!session) return { status: 404, error: copy.paperTrading.sessionNotFound };
    if (session.version !== expectedVersion) return { status: 409, error: copy.paperTrading.conflict };

    const [progress, dataset, activeOrders] = await Promise.all([
      tx.replayProgress.findFirst({ where: progressWhere(id) }),
      tx.marketDataset.findUnique({ where: { id }, select: { priceTickSize: true, barCount: true } }),
      tx.paperOrder.findMany({ where: { sessionId: session.id, status: "PENDING", isProtective: true },
        select: { isProtective: true, side: true, type: true, ocoGroupId: true } }),
    ]);
    if (!progress || !dataset || session.lastProcessedSequence !== progress.currentSequence) return { status: 409, error: copy.paperTrading.conflict };
    if (progress.currentSequence >= dataset.barCount - 1) return { status: 400, error: copy.paperTrading.noNextBar };
    if (!canAttachPositionProtection(session, activeOrders, field)) return { status: 409, error: copy.paperTrading.attachProtectionUnavailable };
    if (activeOrders.length >= MAX_ACTIVE_PROTECTIVE_ORDERS) return { status: 400, error: copy.paperTrading.protectiveOrderLimit(MAX_ACTIVE_PROTECTIVE_ORDERS) };
    if (!isPriceOnTick(price, dataset.priceTickSize)) return { status: 400, error: copy.paperTrading.priceNotOnTick };

    const type = protectionOrderType(field);
    const bar = await tx.marketBar.findUnique({ where: { datasetId_sequence: { datasetId: id, sequence: progress.currentSequence } }, select: { close: true } });
    if (!bar || !isValidProtectivePrice(session.netQuantity, type, price, bar.close)) return { status: 400, error: copy.paperTrading.invalidBracket };

    const orderId = randomUUID();
    const side = session.netQuantity > 0 ? "SELL" : "BUY";
    const opposite = activeOrders.find(order => order.side === side && order.type !== type && order.ocoGroupId !== null);
    const order: PaperOrderData = {
      id: orderId, side, type, status: "PENDING", price, quantity: Math.abs(session.netQuantity),
      riskAmount: null, stopLoss: null, takeProfit: null, reduceOnly: true, isProtective: true,
      ocoGroupId: opposite?.ocoGroupId ?? "remainder:" + orderId,
      createdSequence: progress.currentSequence, activeFromSequence: progress.currentSequence + 1,
      filledSequence: null, filledAt: null, filledPrice: null, cancelReason: null,
    };
    const saved = await tx.paperOrder.create({ data: orderCreateData(session.id, order) });
    await tx.paperTradingSession.update({ where: { id: session.id }, data: { version: { increment: 1 } } });
    await recordReplayCommand(tx, progress.currentSequence, "ORDER_CREATE", { order: serializePaperOrder(saved) });
    await observePropOperation(tx, false);
    await markReplayMutation(tx);
    return { status: 201, error: null };
  });
  if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ snapshot: await getPaperSessionSnapshot(id) }, { status: 201 });
}

export const POST = withReplaySessionRoute(handlePOST, { write: true, annotation: false });
