import { z } from "zod";
import { MAX_MARKET_BARS } from "./types";

export const MAX_AVWAP_POINTS = 512;
const sequence = z.number().int().min(0).max(MAX_MARKET_BARS - 1);
export const anchoredVwapQuery = z.object({
  anchorSequence: sequence,
  revealedSequence: sequence,
  displaySession: z.enum(["ETH", "RTH"]),
  samples: z.array(sequence).min(1).max(MAX_AVWAP_POINTS)
    .refine(samples => samples.every((sample, index) => !index || samples[index - 1] < sample)),
}).strict();

export type AnchoredVwapQuery = z.infer<typeof anchoredVwapQuery>;
export type VwapTotals = { weighted: number; volume: number; missing: number; firstVolumeSequence: number | null };
export type AnchoredVwapPoint = { sequence: number; value: number | null; missing: number; firstVolumeSequence: number | null };
export type AnchoredVwapResponse = {
  through: number; points: AnchoredVwapPoint[]; pending: boolean; sourceSeconds: number;
};

export const emptyVwapTotals = (): VwapTotals => ({ weighted: 0, volume: 0, missing: 0, firstVolumeSequence: null });

export function addVwapBar(totals: VwapTotals, bar: { sequence: number; high: number; low: number; close: number; volume: number | null }) {
  if (bar.volume === null || bar.volume < 0 || !Number.isFinite(bar.volume)) {
    totals.missing++;
  } else if (bar.volume > 0) {
    totals.firstVolumeSequence ??= bar.sequence;
    totals.weighted += (bar.high + bar.low + bar.close) / 3 * bar.volume;
    totals.volume += bar.volume;
  }
}

export function mergeVwapTotals(a: VwapTotals, b: VwapTotals): VwapTotals {
  return { weighted: a.weighted + b.weighted, volume: a.volume + b.volume, missing: a.missing + b.missing,
    firstVolumeSequence: a.firstVolumeSequence ?? b.firstVolumeSequence };
}

export function vwapPoint(sequence: number, totals: VwapTotals): AnchoredVwapPoint {
  return { sequence, value: totals.volume > 0 ? totals.weighted / totals.volume : null,
    missing: totals.missing, firstVolumeSequence: totals.firstVolumeSequence };
}
