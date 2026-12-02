"use client";

import { useId, useState } from "react";
import { useAppearance } from "@/components/appearance-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { resolveChartTheme } from "@/lib/chart-theme";
import { copy } from "@/lib/i18n";
import { MAX_VOLUME_PROFILE_ROWS, VOLUME_PROFILE_LINES, VOLUME_PROFILE_LINE_STYLES, volumeProfileStyleSchema,
  type VolumeProfileStyle } from "@/lib/market-replay/volume-profile-style";

const t = copy.marketReplay.volumeProfile;

export function readVolumeProfileStyle(form: HTMLFormElement, style: VolumeProfileStyle) {
  const data = new FormData(form);
  const number = (name: string) => {
    const value = data.get(name);
    return typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  };
  const color = (name: string, original: string | null) => {
    const value = data.get(name);
    const input = form.elements.namedItem(name) as HTMLInputElement | null;
    return original === null && value === input?.defaultValue ? null : value;
  };
  const line = (name: (typeof VOLUME_PROFILE_LINES)[number]) => ({
    visible: data.has(name + "-visible"), color: color(name + "-color", style[name].color),
    width: number(name + "-width"), pattern: data.get(name + "-pattern"),
  });
  return volumeProfileStyleSchema.safeParse({
    rows: number("rows"), valueAreaPercent: number("valueAreaPercent"), widthPercent: number("widthPercent"),
    barColor: color("barColor", style.barColor), barOpacity: number("barOpacity"), poc: line("poc"), vah: line("vah"), val: line("val"),
  });
}

export function VolumeProfileStyleFields({ style, error }: { style: VolumeProfileStyle; error?: boolean }) {
  const id = useId();
  const { mode } = useAppearance();
  const theme = resolveChartTheme(mode);
  const errorId = id + "-error";
  const describedBy = error ? errorId : undefined;
  const quantities = [
    { key: "rows", label: t.rows, min: 2, max: MAX_VOLUME_PROFILE_ROWS },
    { key: "valueAreaPercent", label: t.valueAreaPercent, min: 1, max: 100 },
    { key: "widthPercent", label: t.widthPercent, min: 1, max: 100 },
    { key: "barOpacity", label: t.barOpacity, min: 0, max: 100 },
  ] as const;
  return <div className="space-y-3">
    <fieldset className="rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{t.bars}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {quantities.map(({ key, label, min, max }) => <div key={key} className="space-y-1">
          <Label htmlFor={id + key}>{label}</Label>
          <Input id={id + key} name={key} type="number" step={1} min={min} max={max} required defaultValue={style[key]}
            aria-describedby={describedBy} />
        </div>)}
        <div className="space-y-1">
          <Label htmlFor={id + "barColor"}>{t.color}</Label>
          <Input id={id + "barColor"} name="barColor" type="color" defaultValue={style.barColor ?? theme.selection} />
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t.rowsHint(MAX_VOLUME_PROFILE_ROWS)}</p>
    </fieldset>
    {VOLUME_PROFILE_LINES.map((name) => {
      const line = style[name];
      return <fieldset key={name} className="rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">{t.line[name]}</legend>
        <div className="grid items-end gap-3 sm:grid-cols-[auto_1fr_1fr_1fr]">
          <Label className="flex min-h-10 items-center gap-2">
            <input name={name + "-visible"} type="checkbox" className="h-4 w-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
              defaultChecked={line.visible} aria-label={t.showLine(t.line[name])} />
            {t.show}
          </Label>
          <div className="space-y-1">
            <Label htmlFor={id + name + "color"}>{t.color}</Label>
            <Input id={id + name + "color"} name={name + "-color"} type="color"
              defaultValue={line.color ?? (name === "poc" ? theme.selection : theme.text)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id + name + "width"}>{copy.marketReplay.lineWidth}</Label>
            <Input id={id + name + "width"} name={name + "-width"} type="number" min={1} max={4} step={1}
              required defaultValue={line.width} aria-describedby={describedBy} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id + name + "pattern"}>{t.patternLabel}</Label>
            <Select name={name + "-pattern"} defaultValue={line.pattern}>
              <SelectTrigger id={id + name + "pattern"}><SelectValue /></SelectTrigger>
              <SelectContent position="popper">
                {VOLUME_PROFILE_LINE_STYLES.map((pattern) => <SelectItem key={pattern} value={pattern}>{t.pattern[pattern]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
      </fieldset>;
    })}
    {error && <p id={errorId} role="alert" className="text-sm text-destructive">{t.invalidStyle}</p>}
  </div>;
}

export function FixedVolumeProfileSettings({ style, onClose, onSave }: {
  style: VolumeProfileStyle; onClose: () => void; onSave: (style: VolumeProfileStyle) => Promise<boolean>;
}) {
  const [invalid, setInvalid] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  return <Dialog open title={t.fixedSettings} onClose={() => { if (!saving) onClose(); }}>
    <form className="space-y-4" noValidate onSubmit={async (event) => {
      event.preventDefault();
      if (saving) return;
      const result = readVolumeProfileStyle(event.currentTarget, style);
      setInvalid(!result.success);
      setSaveError(false);
      if (!result.success) return;
      setSaving(true);
      try {
        if (await onSave(result.data)) onClose();
        else setSaveError(true);
      } catch { setSaveError(true); }
      finally { setSaving(false); }
    }}>
      <fieldset disabled={saving}><VolumeProfileStyleFields style={style} error={invalid} /></fieldset>
      {saveError && <p role="alert" className="text-sm text-destructive">{copy.marketReplay.drawingSaveError}</p>}
      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{copy.common.cancel}</Button>
        <Button type="submit" disabled={saving}>{saving ? copy.marketReplay.drawingSaving : t.applyStyle}</Button>
      </div>
    </form>
  </Dialog>;
}
