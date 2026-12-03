import { z } from "zod";
import { MARKET_CONTEXTS } from "./paper-trading/training-gate";
import { PROTECTIVE_PRICE_FIELDS } from "./paper-trading/protective-orders";
import { copy } from "./i18n";
import {
  deduplicateTagNames,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_TRADE,
  normalizeTagName,
} from "./trade-journal/tags";
import {
  ABR_LENGTH_MAX,
  ABR_LENGTH_MIN,
  MAX_DISPLAY_INTERVAL_SECONDS,
  MAX_REPLAY_ADVANCE_COUNT,
  MAX_REPLAY_SYNC_SOURCE_BARS,
  MAX_REPLAY_BULK_SOURCE_BARS,
  isPlaybackRate,
} from "./market-replay/types";
import {
  MAX_TRADE_REASON_NAME_LENGTH,
  MAX_TRADE_REASONS_PER_ENTRY,
  normalizeTradeReasonName,
} from "./paper-trading/trade-reasons";

import {
  MAX_REVIEW_LENGTH,
  MAX_REVIEW_TEMPLATE_NAME_LENGTH,
  normalizeReviewTemplateName,
  reviewLength,
} from "./paper-trading/review-templates";

export const reviewTemplateSchema = z.object({
  name: z.string().transform(normalizeReviewTemplateName)
    .refine((value) => value.length > 0, copy.paperTrading.reviewTemplateNameRequired)
    .refine((value) => reviewLength(value) <= MAX_REVIEW_TEMPLATE_NAME_LENGTH, copy.paperTrading.reviewTemplateNameTooLong),
  content: z.string()
    .refine((value) => value.trim().length > 0, copy.paperTrading.reviewTemplateContentRequired)
    .refine((value) => reviewLength(value) <= MAX_REVIEW_LENGTH, copy.paperTrading.reviewTooLong),
});

export const reviewTemplateRenameSchema = reviewTemplateSchema.pick({ name: true }).strict();

const displaySessionSchema = z.enum(["ETH", "RTH"]);

export const SIMULATION_WORK_LIMIT = 50_000_000;

export const datasetSchema = z.object({
  name: z.string().trim().min(1, copy.api.datasetNameRequired).max(120),
  description: z.string().trim().max(500).optional().nullable(),
});

export const tradeJournalSchema = z.object({
  name: z.string().trim().min(1, copy.api.journalNameRequired).max(120),
  description: z.string().trim().max(500).optional().nullable(),
});

export const priceTickSizeSchema = z.coerce.number({ invalid_type_error: copy.marketReplay.validation.invalidPriceTickSize })
  .finite(copy.marketReplay.validation.invalidPriceTickSize)
  .positive(copy.marketReplay.validation.invalidPriceTickSize)
  .max(1_000_000_000_000, copy.marketReplay.validation.invalidPriceTickSize);

const sourceIntervalSecondsSchema = z.coerce.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS);
const marketDatasetShape = {
  name: z.string().trim().min(1, copy.marketReplay.validation.datasetNameRequired).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  symbol: z.string().trim().min(1, copy.marketReplay.validation.symbolRequired).max(80),
  timeframe: z.string().trim().min(1, copy.marketReplay.validation.timeframeRequired).max(30),
  timezone: z.string().trim().min(1, copy.marketReplay.validation.timezoneRequired).max(100),
  priceTickSize: priceTickSizeSchema,
  barEmissionMode: z.enum(["UNKNOWN", "TRADE_DRIVEN", "DENSE"]).default("UNKNOWN"),
  sessionMode: z.enum(["TWENTY_FOUR_SEVEN", "DAILY_SESSION"]).default("TWENTY_FOUR_SEVEN"),
  sessionOpenMinute: z.coerce.number().int().min(0).max(1_439).optional().nullable(),
  sessionCloseMinute: z.coerce.number().int().min(1).max(1_440).optional().nullable(),
  tradingWeekdays: z.union([z.string(), z.array(z.number().int().min(1).max(7))]).transform((value) => (
    Array.isArray(value) ? value : value.split(",").map(Number).filter((day) => day >= 1 && day <= 7)
  )),
};

function validateMarketDataset(value: {
  timezone: string;
  sourceIntervalSeconds: number | null;
  sessionMode: "TWENTY_FOUR_SEVEN" | "DAILY_SESSION";
  sessionOpenMinute?: number | null;
  sessionCloseMinute?: number | null;
  tradingWeekdays: number[];
}, ctx: z.RefinementCtx) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: value.timezone }); } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["timezone"], message: copy.marketReplay.validation.invalidTimezone });
  }
  if (value.sessionMode === "DAILY_SESSION") {
    if (value.sessionOpenMinute == null || value.sessionCloseMinute == null || value.sessionOpenMinute >= value.sessionCloseMinute) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sessionCloseMinute"], message: copy.marketReplay.validation.invalidSession });
    } else if (value.sourceIntervalSeconds !== null
      && (value.sessionCloseMinute - value.sessionOpenMinute) * 60 % value.sourceIntervalSeconds !== 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sourceIntervalSeconds"], message: copy.marketReplay.validation.sessionIntervalMismatch });
    }
    if (!value.tradingWeekdays.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tradingWeekdays"], message: copy.marketReplay.validation.weekdaysRequired });
  }
}

export const marketDatasetSchema = z.object({
  ...marketDatasetShape,
  sourceIntervalSeconds: sourceIntervalSecondsSchema,
}).superRefine(validateMarketDataset);

export const marketDatasetImportSchema = z.object({
  ...marketDatasetShape,
  sourceIntervalSeconds: sourceIntervalSecondsSchema.nullable(),
}).superRefine(validateMarketDataset);

export const replayProgressSchema = z.object({
  startSequence: z.coerce.number().int().min(0),
  currentSequence: z.coerce.number().int().min(-1),
  playbackRate: z.coerce.number().int().refine(isPlaybackRate, copy.marketReplay.validation.unsupportedSpeed),
  displayIntervalSeconds: z.coerce.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS),
  displaySession: displaySessionSchema.default("ETH"),
});

export const replayStartSchema = z.object({
  timestamp: z.string().datetime(),
  playbackRate: z.coerce.number().int().refine(isPlaybackRate),
  displayIntervalSeconds: z.coerce.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS),
  displaySession: displaySessionSchema.default("ETH"),
});

export const replayWindowSchema = z.object({
  displayIntervalSeconds: z.coerce.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS),
  displaySession: displaySessionSchema.default("ETH"),
  endSequence: z.coerce.number().int().min(-1),
  visibleCount: z.coerce.number().int().min(1).max(2_000).default(200),
  warmupCount: z.coerce.number().int().min(0).max(1_000).default(0),
  focusSequence: z.coerce.number().int().min(0).optional(),
});

export const paperSessionSchema = z.object({
  initialCapital: z.coerce.number().finite().positive().max(1_000_000_000_000),
  currency: z.string().trim().min(1).max(12),
  commissionBps: z.coerce.number().finite().min(0).max(10_000),
  slippageBps: z.coerce.number().finite().min(0).max(10_000),
});

export const strategyChecklistSchema = z.array(z.object({ id: z.string().min(1).max(120), text: z.string().trim().min(1).max(1000) }).strict()).max(100)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length && new Set(items.map((item) => item.text)).size === items.length, copy.trainingGate.itemRequired);
const checklistDisciplineSchema = z.object({ mode: z.literal("CHECKLIST").optional(), strategyId: z.string().min(1), strategyName: z.string().min(1), checklistVersion: z.number().int().positive(),
  checklist: strategyChecklistSchema.refine((items) => items.length > 0, copy.trainingGate.required), confirmedAt: z.string().datetime() });
const planTextSchema = z.string().trim().min(1, copy.trainingGate.planRequired)
  .refine((value) => Array.from(value).length <= 800, copy.trainingGate.planTooLong);
const planDisciplineSchema = z.object({ mode: z.literal("PLAN"), context: z.enum(MARKET_CONTEXTS), plan: planTextSchema,
  displayIntervalSeconds: z.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS), confirmedSequence: z.number().int().min(-1), confirmedAt: z.string().datetime() });
export const entryDisciplineSchema = z.union([checklistDisciplineSchema, planDisciplineSchema]);
export const trainingGateStateSchema = z.object({ tradeCount: z.number().int().positive().max(2147483647), active: z.boolean(), targetCount: z.number().int().nonnegative(),
  autoEnabled: z.boolean(), lossThreshold: z.number().int().positive().max(2147483647), nextMode: z.enum(["CHECKLIST", "PLAN"]), activeMode: z.enum(["CHECKLIST", "PLAN"]).nullable(),
  completedCount: z.number().int().nonnegative(), lossStreak: z.number().int().nonnegative(), activationCount: z.number().int().nonnegative(),
  source: z.enum(["MANUAL", "LOSS_STREAK"]).nullable(), activatedAtSequence: z.number().int().min(-1).nullable(), cancelledOrderCount: z.number().int().nonnegative() });
export const gateApprovalSchema = z.union([
  z.object({ mode: z.literal("CHECKLIST").optional(), strategyId: z.string().min(1), checklistVersion: z.number().int().positive(), checkedItemIds: z.array(z.string().min(1)).min(1).max(100) }).strict(),
  z.object({ mode: z.literal("PLAN"), context: z.enum(MARKET_CONTEXTS), plan: planTextSchema,
    displayIntervalSeconds: z.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS) }).strict(),
]);

export const paperOrderSchema = z.object({
  gateApproval: gateApprovalSchema.optional(),
  side: z.enum(["BUY", "SELL"]),
  type: z.enum(["MARKET", "LIMIT", "STOP"]),
  quantity: z.coerce.number().finite().positive().max(1_000_000_000_000),
  riskAmount: z.coerce.number().finite().positive().max(1_000_000_000_000).optional().nullable(),
  price: z.coerce.number().finite().optional().nullable(),
  stopLoss: z.coerce.number().finite().optional().nullable(),
  takeProfit: z.coerce.number().finite().optional().nullable(),
  reduceOnly: z.boolean().optional().default(false),
  executeAtCurrentClose: z.boolean().optional().default(false),
  expectedVersion: z.coerce.number().int().positive(),
}).superRefine((value, ctx) => {
  if (value.type !== "MARKET" && value.price == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["price"], message: copy.paperTrading.priceRequired });
  }
  if (value.executeAtCurrentClose && (value.type !== "MARKET" || !value.reduceOnly)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["executeAtCurrentClose"], message: copy.paperTrading.immediateCloseInvalid });
  }
});

export const paperOrderUpdateSchema = z.object({
  attachProtection: z.enum(PROTECTIVE_PRICE_FIELDS).optional(),
  quantityMode: z.enum(["ALL", "FIXED"]).optional(),
  quantity: z.coerce.number().finite().positive().max(1_000_000_000_000).optional(),
  price: z.coerce.number().finite().optional(),
  stopLoss: z.coerce.number().finite().optional().nullable(),
  takeProfit: z.coerce.number().finite().optional().nullable(),
  riskAmount: z.coerce.number().finite().positive().max(1_000_000_000_000).optional().nullable(),
  expectedVersion: z.coerce.number().int().positive(),
}).refine((value) => value.quantityMode !== undefined || value.quantity !== undefined || value.price !== undefined
  || value.stopLoss !== undefined || value.takeProfit !== undefined || value.riskAmount !== undefined,
copy.paperTrading.orderUpdateRequired).refine((value) => {
  if (!value.attachProtection) return true;
  const other = value.attachProtection === "stopLoss" ? "takeProfit" : "stopLoss";
  return typeof value[value.attachProtection] === "number" && value[other] === undefined && value.price === undefined
    && value.quantity === undefined && value.quantityMode === undefined && value.riskAmount === undefined;
}, copy.paperTrading.orderUpdateRequired);

export const MAX_ACTIVE_PROTECTIVE_ORDERS = 100;
export const paperPartialExitSchema = z.object({
  sourceOrderId: z.string().min(1).max(120),
  price: z.coerce.number().finite().positive(),
  quantity: z.coerce.number().finite().positive().max(1_000_000_000_000),
  expectedVersion: z.coerce.number().int().positive(),
}).strict();

export const paperPositionProtectionSchema = z.object({
  field: z.enum(PROTECTIVE_PRICE_FIELDS),
  price: z.coerce.number().finite().positive(),
  expectedVersion: z.coerce.number().int().positive(),
}).strict();

export const paperAdvanceSchema = z.object({
  snapshotMode: z.literal("LIVE").optional(),
  sourceCount: z.boolean().optional(),
  flatOnly: z.boolean().optional(),
  abrHistoryStartSequence: z.number().int().nonnegative().optional(),
  requestId: z.string().trim().min(1).max(120).optional(),
  historyVersion: z.coerce.number().int().positive().optional(),
  expectedCurrentSequence: z.coerce.number().int().min(-1),
  expectedVersion: z.coerce.number().int().positive().optional().nullable(),
  count: z.coerce.number().int().min(1).max(MAX_REPLAY_ADVANCE_COUNT).default(1),
  displayIntervalSeconds: z.coerce.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS).optional(),
  displaySession: displaySessionSchema.default("ETH"),
  abrValue: z.coerce.number().finite().positive().optional().nullable(),
  abrLength: z.coerce.number().int().min(ABR_LENGTH_MIN).max(ABR_LENGTH_MAX).default(8),
  displayUtcOffsetMinutes: z.coerce.number().int().min(-840).max(840).default(0),
}).superRefine((value, context) => {
  if (value.flatOnly && (!value.requestId || value.displayIntervalSeconds === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: copy.marketReplay.validation.progressInvalid });
  }
  if (value.abrHistoryStartSequence !== undefined && value.abrHistoryStartSequence > value.expectedCurrentSequence + 1) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: copy.marketReplay.validation.progressInvalid });
  }
});

export const replayChunksSchema = z.object({
  version: z.coerce.number().int().positive(),
  historyVersion: z.coerce.number().int().positive().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const paperSessionStateSchema = z.object({
  id: z.string().min(1).max(120),
  datasetId: z.string().min(1).max(120),
  initialCapital: z.number().finite().positive(),
  currency: z.string().min(1).max(12),
  commissionBps: z.number().finite().min(0).max(10_000),
  slippageBps: z.number().finite().min(0).max(10_000),
  lastProcessedSequence: z.number().int().min(-1),
  netQuantity: z.number().finite(),
  activeCycleKey: z.string().max(2048).nullable().optional(),
  trainingGate: trainingGateStateSchema.nullable().optional(),
  averageEntryPrice: z.number().finite().nullable(),
  realizedPnl: z.number().finite(),
  totalFees: z.number().finite().min(0),
  totalSlippage: z.number().finite().min(0),
  peakEquity: z.number().finite(),
  maxDrawdown: z.number().finite().min(0),
  version: z.number().int().positive(),
});

const paperOrderDataSchema = z.object({
  discipline: entryDisciplineSchema.nullable().optional(),
  id: z.string().min(1).max(2048), side: z.enum(["BUY", "SELL"]),
  type: z.enum(["MARKET", "LIMIT", "STOP"]),
  status: z.enum(["PENDING", "FILLED", "CANCELLED", "REJECTED"]),
  quantity: z.number().finite().positive(), riskAmount: z.number().finite().positive().nullable(),
  price: z.number().finite().nullable(), stopLoss: z.number().finite().nullable(),
  takeProfit: z.number().finite().nullable(), reduceOnly: z.boolean(), isProtective: z.boolean(),
  ocoGroupId: z.string().max(2048).nullable(), parentOrderId: z.string().max(2048).nullable().optional(), createdSequence: z.number().int().min(-1),
  activeFromSequence: z.number().int().min(0), filledSequence: z.number().int().min(0).nullable(),
  filledAt: z.string().datetime().nullable(), filledPrice: z.number().finite().nullable(),
  cancelReason: z.string().max(120).nullable(), createdAt: z.string().datetime().optional(),
});

const paperFillDataSchema = z.object({
  id: z.string().min(1).max(2048), orderId: z.string().min(1).max(2048),
  cycleKey: z.string().max(2048).nullable().optional(),
  sequence: z.number().int().min(0), timestamp: z.string().datetime(), side: z.enum(["BUY", "SELL"]),
  price: z.number().finite().positive(), quantity: z.number().finite().positive(),
  fee: z.number().finite().min(0), slippageCost: z.number().finite().min(0), realizedPnl: z.number().finite(),
  closedQuantity: z.number().finite().min(0), openedQuantity: z.number().finite().min(0),
  netQuantityAfter: z.number().finite(), averagePriceAfter: z.number().finite().nullable(),
  reason: z.enum(["ENTRY", "ADD", "REDUCE", "CLOSE", "REVERSE", "STOP_LOSS", "TAKE_PROFIT"]),
});

const paperEquityPointDataSchema = z.object({
  sequence: z.number().int().min(0), timestamp: z.string().datetime(),
  balance: z.number().finite(), equity: z.number().finite(), drawdown: z.number().finite().min(0),
});

const paperJournalContextSchema = z.object({
  abrValue: z.number().finite().positive().nullable(),
  abrLength: z.number().int().min(ABR_LENGTH_MIN).max(ABR_LENGTH_MAX),
  displayIntervalSeconds: z.number().int().min(1).max(MAX_DISPLAY_INTERVAL_SECONDS),
  displaySession: displaySessionSchema,
  displayUtcOffsetMinutes: z.number().int().min(-840).max(840),
  priceTickSize: z.number().finite().positive(),
});

const paperPositionLotDataSchema = paperJournalContextSchema.extend({
  discipline: entryDisciplineSchema.nullable().optional(), entryNetPnl: z.number().finite().nullable().optional(),
  id: z.string().min(1).max(4096), entryFillId: z.string().min(1).max(2048),
  side: z.enum(["LONG", "SHORT"]), openedSequence: z.number().int().min(0),
  openedAt: z.string().datetime(), entryPrice: z.number().finite().positive(),
  entryOrderType: z.enum(["MARKET", "LIMIT", "STOP"]).nullable(),
  initialStopPrice: z.number().finite().positive().nullable(),
  initialQuantity: z.number().finite().positive(), remainingQuantity: z.number().finite().positive(),
  initialRisk: z.number().finite().min(0).nullable(), actualRisk: z.number().finite().min(0),
});

const replayJournalEntryDraftSchema = paperJournalContextSchema.extend({
  discipline: entryDisciplineSchema.nullable().optional(),
  id: z.string().min(1).max(8192), lotId: z.string().min(1).max(4096),
  cycleKey: z.string().max(2048).nullable().optional(),
  direction: z.enum(["LONG", "SHORT"]), quantity: z.number().finite().positive(),
  openedSequence: z.number().int().min(0), openedAt: z.string().datetime(),
  closedSequence: z.number().int().min(0), closedAt: z.string().datetime(),
  entryPrice: z.number().finite().positive(), entryOrderType: z.enum(["MARKET", "LIMIT", "STOP"]).nullable(),
  exitPrice: z.number().finite().positive(),
  initialStopPrice: z.number().finite().positive().nullable(),
  initialRisk: z.number().finite().min(0), actualRisk: z.number().finite().min(0),
  gainLoss: z.number().finite(),
});

const paperReplayDeltaSchema = z.object({
  contextRuns: z.array(z.object({
    fromSequence: z.number().int().nonnegative(), toSequence: z.number().int().nonnegative(),
    generation: z.number().int().positive(), context: paperJournalContextSchema.nullable(),
  })).max(MAX_REPLAY_SYNC_SOURCE_BARS).optional(),
  state: paperSessionStateSchema,
  activeOrders: z.array(paperOrderDataSchema).max(10_000),
  orderChanges: z.array(paperOrderDataSchema).max(10_000),
  fills: z.array(paperFillDataSchema).max(10_000),
  equityPoints: z.array(paperEquityPointDataSchema).max(MAX_REPLAY_SYNC_SOURCE_BARS),
  openLots: z.array(paperPositionLotDataSchema).max(10_000),
  journalEntries: z.array(replayJournalEntryDraftSchema).max(10_000),
  fingerprint: z.string().min(1).max(100_000),
});

export const replaySyncSchema = z.object({
  generation: z.coerce.number().int().positive(),
  requestId: z.string().trim().min(1).max(120),
  confirmedSequence: z.coerce.number().int().min(-1),
  syncVersion: z.coerce.number().int().min(0),
  dataVersion: z.coerce.number().int().positive(),
  historyVersion: z.coerce.number().int().positive().optional(),
  expectedPaperVersion: z.coerce.number().int().positive().optional().nullable(),
  targetSequence: z.coerce.number().int().min(0),
  paperDelta: paperReplayDeltaSchema.nullable(),
}).superRefine((value, context) => {
  if (value.targetSequence <= value.confirmedSequence || value.targetSequence - value.confirmedSequence > MAX_REPLAY_SYNC_SOURCE_BARS) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: copy.marketReplay.validation.progressInvalid });
  }
});

export const replayServerSyncSchema = z.object({
  snapshotMode: z.literal("LIVE").optional(),
  batchMode: z.literal("BULK").optional(),
  generation: z.number().int().positive(), requestId: z.string().trim().min(1).max(120),
  confirmedSequence: z.number().int().min(-1), syncVersion: z.number().int().min(0),
  dataVersion: z.number().int().positive(), historyVersion: z.number().int().positive(),
  expectedPaperVersion: z.number().int().positive().nullable(), targetSequence: z.number().int().min(0),
  contextRuns: z.array(z.object({
    fromSequence: z.number().int().nonnegative(), toSequence: z.number().int().nonnegative(),
    generation: z.number().int().positive(), context: paperJournalContextSchema.nullable(),
  })).max(MAX_REPLAY_BULK_SOURCE_BARS),
}).strict().superRefine((value, context) => {
  const maximum = value.batchMode === "BULK" ? MAX_REPLAY_BULK_SOURCE_BARS : MAX_REPLAY_SYNC_SOURCE_BARS;
  if (value.contextRuns.length > maximum || value.targetSequence <= value.confirmedSequence || value.targetSequence - value.confirmedSequence > maximum) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: copy.marketReplay.validation.progressInvalid });
  }
});

export const replayTradeAnnotationsQuerySchema = z.object({
  fromSequence: z.coerce.number().int().min(0).optional(),
  toSequence: z.coerce.number().int().min(0).optional(),
  journalNo: z.coerce.number().int().positive().optional(),
  journalSessionId: z.string().trim().min(1).max(128).optional(),
}).superRefine((value, context) => {
  const rangeProvided = value.fromSequence !== undefined || value.toSequence !== undefined;
  if (value.journalNo === undefined && (!rangeProvided || value.fromSequence === undefined || value.toSequence === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: copy.marketReplay.validation.annotationQueryRequired });
  }
  if (value.fromSequence !== undefined && value.toSequence !== undefined && value.fromSequence > value.toSequence) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: copy.marketReplay.validation.annotationRangeInvalid });
  }
});

export const replayJournalEntryUpdateSchema = z.object({
  setupOptionId: z.string().trim().min(1).max(120).nullable().optional(),
  tradeReasonIds: z.array(z.string().trim().min(1).max(120))
    .max(MAX_TRADE_REASONS_PER_ENTRY)
    .refine((values) => new Set(values).size === values.length)
    .optional(),
  review: z.string().refine((value) => reviewLength(value) <= MAX_REVIEW_LENGTH, copy.paperTrading.reviewTooLong).optional(),
  expectedReview: z.string().optional(),
  expectedProjectionId: z.string().optional(),
  aiSourceRunId: z.string().optional(),
}).refine(
  (value) => value.setupOptionId !== undefined || value.tradeReasonIds !== undefined || value.review !== undefined,
);

export const replayJournalSessionNameSchema = z.object({
  name: z.string().trim()
    .min(1, copy.paperTrading.journalSessionNameRequired)
    .max(80, copy.paperTrading.journalSessionNameTooLong),
});

export const paperResetSchema = z.object({ action: z.enum(["RESET", "CHANGE_START"]) });

export const tradeOptionSchema = z.object({
  checklist: strategyChecklistSchema.optional(),
  type: z.enum(["INSTRUMENT", "STRATEGY"]),
  name: z.string().trim().min(1, copy.api.optionNameRequired).max(80),
});

export const tradeOptionUpdateSchema = z
  .object({
    name: z.string().trim().min(1, copy.api.optionNameRequired).max(80).optional(),
    active: z.boolean().optional(),
    checklist: strategyChecklistSchema.optional(),
    checklistVersion: z.number().int().positive().optional(),
  })
  .refine((value) => value.name !== undefined || value.active !== undefined || value.checklist !== undefined, {
    message: copy.api.optionNameRequired,
  });

export const tradeTagNameSchema = z
  .string()
  .transform(normalizeTagName)
  .pipe(
    z
      .string()
      .min(1, copy.api.tagNameRequired)
      .max(MAX_TAG_NAME_LENGTH, copy.api.tagNameTooLong),
  );

export const tradeTagSchema = z.object({
  name: tradeTagNameSchema,
});

export const tradeTagUpdateSchema = tradeTagSchema;

export const tradeReasonNameSchema = z
  .string()
  .transform(normalizeTradeReasonName)
  .pipe(
    z
      .string()
      .min(1, copy.api.tradeReasonNameRequired)
      .max(MAX_TRADE_REASON_NAME_LENGTH, copy.api.tradeReasonNameTooLong),
  );

export const tradeReasonSchema = z.object({
  name: tradeReasonNameSchema,
});

export const tradeReasonUpdateSchema = tradeReasonSchema;

export const tradeTagsReplaceSchema = z.object({
  tags: z
    .array(tradeTagNameSchema)
    .max(MAX_TAGS_PER_TRADE, copy.api.tooManyTradeTags)
    .transform(deduplicateTagNames),
});

export const simulationConfigSchema = z
  .object({
    datasetId: z.string().min(1),
    initialCapital: z.coerce.number().positive().max(1_000_000_000),
    riskPercent: z.coerce.number().positive().max(100),
    simulationCount: z.coerce.number().int().min(1).max(50_000),
    tradesPerSimulation: z.coerce.number().int().min(1).max(5_000),
    compoundingMode: z.enum(["SIMPLE_FIXED_RISK", "COMPOUND", "STEP_COMPOUND"]),
    stepSize: z.coerce.number().positive().optional().nullable(),
    ruinThreshold: z.coerce.number().min(0),
    samplingMethod: z.literal("BOOTSTRAP_WITH_REPLACEMENT"),
  })
  .superRefine((value, ctx) => {
    if (value.compoundingMode === "STEP_COMPOUND" && !value.stepSize) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stepSize"],
        message: copy.api.stepSizeRequired,
      });
    }

    if (value.simulationCount * value.tradesPerSimulation > SIMULATION_WORK_LIMIT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["simulationCount"],
        message: copy.api.simulationLimit,
      });
    }
  });
