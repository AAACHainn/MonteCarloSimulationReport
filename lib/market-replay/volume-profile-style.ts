import { z } from "zod";

export const DEFAULT_VOLUME_PROFILE_ROWS = 48;
export const MAX_VOLUME_PROFILE_ROWS = 200;
export const DEFAULT_VALUE_AREA_PERCENT = 70;
export const VOLUME_PROFILE_LINES = ["poc", "vah", "val"] as const;
export const VOLUME_PROFILE_LINE_STYLES = ["SOLID", "DASHED", "DOTTED"] as const;
export const volumeProfileRowsSchema = z.number().int().min(2).max(MAX_VOLUME_PROFILE_ROWS);
const color = z.string().regex(/^#[0-9a-f]{6}$/i).nullable();
const percent = z.number().int().min(1).max(100);
const opacity = z.number().int().min(0).max(100);
const line = z.object({
  visible: z.boolean(), color, width: z.number().int().min(1).max(4), pattern: z.enum(VOLUME_PROFILE_LINE_STYLES),
  opacity: opacity.default(100),
}).strict();
export const volumeProfileStyleSchema = z.object({
  rows: volumeProfileRowsSchema, valueAreaPercent: percent,
  barColor: color, barOpacity: opacity, widthPercent: percent,
  poc: line, vah: line, val: line,
}).strict();
export type VolumeProfileStyle = z.infer<typeof volumeProfileStyleSchema>;

export const DEFAULT_VOLUME_PROFILE_STYLE: VolumeProfileStyle = {
  rows: DEFAULT_VOLUME_PROFILE_ROWS, valueAreaPercent: DEFAULT_VALUE_AREA_PERCENT,
  barColor: null, barOpacity: 32, widthPercent: 33,
  poc: { visible: true, color: null, width: 1, pattern: "SOLID", opacity: 100 },
  vah: { visible: true, color: null, width: 1, pattern: "DASHED", opacity: 100 },
  val: { visible: true, color: null, width: 1, pattern: "DASHED", opacity: 100 },
};
