"use client";

import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { useAppearance } from "@/components/appearance-provider";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OptionPopoverContent } from "@/components/ui/option-popover";
import { resolveChartTheme } from "@/lib/chart-theme";
import { copy } from "@/lib/i18n";
import { MAX_VOLUME_PROFILE_ROWS, VOLUME_PROFILE_LINES, VOLUME_PROFILE_LINE_STYLES, volumeProfileStyleSchema,
  type VolumeProfileStyle } from "@/lib/market-replay/volume-profile-style";

const t = copy.marketReplay.volumeProfile;
type LineName = (typeof VOLUME_PROFILE_LINES)[number];
type LineStyle = VolumeProfileStyle[LineName];
const widthOptions = [1, 2, 3, 4] as const;

export function readVolumeProfileStyle(form: HTMLFormElement, style: VolumeProfileStyle, data = new FormData(form)) {
  const number = (name: string) => {
    const value = data.get(name);
    return typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  };
  const color = (name: string, original: string | null) => {
    const value = data.get(name);
    const input = form.elements.namedItem(name) as HTMLInputElement | null;
    return original === null && value === input?.defaultValue ? null : value;
  };
  const line = (name: LineName) => ({
    visible: data.has(name + "-visible"), color: data.get(name + "-color") || null,
    width: number(name + "-width"), pattern: data.get(name + "-pattern"), opacity: number(name + "-opacity"),
  });
  return volumeProfileStyleSchema.safeParse({
    rows: number("rows"), valueAreaPercent: number("valueAreaPercent"), widthPercent: number("widthPercent"),
    barColor: color("barColor", style.barColor), barOpacity: number("barOpacity"), poc: line("poc"), vah: line("vah"), val: line("val"),
  });
}

function LineSample({ color, width, pattern, opacity }: Pick<LineStyle, "width" | "pattern" | "opacity"> & { color: string }) {
  const borderStyle = pattern === "SOLID" ? "solid" : pattern === "DASHED" ? "dashed" : "dotted";
  return <span aria-hidden="true" className="block w-9" style={{
    borderTopStyle: borderStyle, borderTopWidth: width, borderTopColor: color, opacity: opacity / 100,
  }} />;
}

function VolumeProfileLineEditor({ name, initial, defaultColor }: { name: LineName; initial: LineStyle; defaultColor: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [line, setLine] = useState(initial);
  const [opacityText, setOpacityText] = useState<string | null>(null);
  const color = line.color ?? defaultColor;
  const title = t.lineSettings(t.line[name]);
  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) setOpacityText(null);
  }
  function setOpacity(opacity: number) {
    setLine((current) => ({ ...current, opacity }));
  }
  return <>
    <input type="hidden" name={name + "-color"} value={line.color ?? ""} />
    <input type="hidden" name={name + "-width"} value={line.width} />
    <input type="hidden" name={name + "-pattern"} value={line.pattern} />
    <input type="hidden" name={name + "-opacity"} value={line.opacity} />
    <Popover.Root modal open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild>
        <Button type="button" variant="outline" aria-label={title} className="gap-2 px-2.5">
          <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-sm border border-border" style={{ backgroundColor: color }} />
          <LineSample {...line} color={color} />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <button type="button" aria-hidden="true" tabIndex={-1}
          className="pointer-events-auto fixed inset-0 z-[199] bg-transparent"
          onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onClick={(event) => { event.stopPropagation(); changeOpen(false); }} />
      </Popover.Portal>
      <Popover.Portal>
        <OptionPopoverContent aria-labelledby={id + "-title"} className="w-72 overflow-y-auto p-3"
          onKeyDown={(event) => event.stopPropagation()}
          onPointerDownOutside={(event) => {
            // Let the backdrop finish the click before exposing the parent dialog's controls.
            event.preventDefault();
          }}>
          <div className="space-y-3">
            <h4 id={id + "-title"} className="text-sm font-medium">{title}</h4>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={id + "-color"}>{t.color}</Label>
              <Input id={id + "-color"} type="color" value={color} className="w-16 px-1"
                onChange={(event) => setLine((current) => ({ ...current, color: event.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={id + "-opacity"}>{t.lineOpacity}</Label>
              <div className="flex items-center gap-2">
                <input id={id + "-opacity"} type="range" min={0} max={100} step={1} value={line.opacity}
                  className="h-10 min-w-0 flex-1 focus-visible:ring-2 focus-visible:ring-ring" style={{ accentColor: color }}
                  onChange={(event) => { setOpacityText(null); setOpacity(event.target.valueAsNumber); }} />
                <Input type="number" step={1} min={0} max={100} aria-label={t.lineOpacity}
                  className="w-20 shrink-0 px-2 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  value={opacityText ?? line.opacity} onBlur={() => setOpacityText(null)} onChange={(event) => {
                    setOpacityText(event.target.value);
                    const value = event.target.valueAsNumber;
                    if (Number.isInteger(value) && value >= 0 && value <= 100) setOpacity(value);
                  }} />
              </div>
            </div>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{copy.marketReplay.lineWidth}</legend>
              <div className="grid grid-cols-4 gap-1">
                {widthOptions.map((width) => <Button key={width} type="button" aria-pressed={line.width === width}
                  aria-label={t.lineWidthChoice(width)} title={t.lineWidthChoice(width)}
                  variant={line.width === width ? "secondary" : "outline"} className="min-w-0 px-1 aria-pressed:border-primary"
                  onClick={() => setLine((current) => ({ ...current, width }))}>
                  <LineSample color="currentColor" width={width} pattern="SOLID" opacity={100} />
                </Button>)}
              </div>
            </fieldset>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t.patternLabel}</legend>
              <div className="grid grid-cols-3 gap-1">
                {VOLUME_PROFILE_LINE_STYLES.map((pattern) => <Button key={pattern} type="button" aria-pressed={line.pattern === pattern}
                  aria-label={t.pattern[pattern]} title={t.pattern[pattern]}
                  variant={line.pattern === pattern ? "secondary" : "outline"} className="min-w-0 px-1 aria-pressed:border-primary"
                  onClick={() => setLine((current) => ({ ...current, pattern }))}>
                  <LineSample color="currentColor" width={2} pattern={pattern} opacity={100} />
                </Button>)}
              </div>
            </fieldset>
          </div>
        </OptionPopoverContent>
      </Popover.Portal>
    </Popover.Root>
  </>;
}

export function VolumeProfileStyleFields({ style, error }: {
  style: VolumeProfileStyle; error?: boolean;
}) {
  const id = useId();
  const { mode } = useAppearance();
  const theme = resolveChartTheme(mode);
  const errorId = id + "-error";
  const rowsHintId = id + "-rows-hint";
  const describedBy = error ? errorId : undefined;
  const quantities = [
    { key: "rows", label: t.rows, min: 2, max: MAX_VOLUME_PROFILE_ROWS },
    { key: "valueAreaPercent", label: t.valueAreaPercent, min: 1, max: 100 },
    { key: "widthPercent", label: t.widthPercent, min: 1, max: 100 },
    { key: "barOpacity", label: t.barOpacity, min: 0, max: 100 },
  ] as const;
  return <div className="space-y-3">
    <section aria-labelledby={id + "-bars"} className="space-y-2">
      <h3 id={id + "-bars"} className="text-sm font-semibold text-foreground">{t.barSettings}</h3>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {quantities.map(({ key, label, min, max }) => {
          const showRowsHint = key === "rows";
          return <div key={key} className="min-w-0 space-y-1">
            <Label htmlFor={id + key}>{label}</Label>
            <Input id={id + key} name={key} type="number" step={1} min={min} max={max} required defaultValue={style[key]}
              className="tabular-nums" aria-describedby={showRowsHint ? [rowsHintId, describedBy].filter(Boolean).join(" ") : describedBy} />
            {showRowsHint && <p id={rowsHintId} className="text-xs text-muted-foreground">{t.rowsHint(MAX_VOLUME_PROFILE_ROWS)}</p>}
          </div>;
        })}
        <div className="col-span-2 flex items-center gap-3">
          <Label htmlFor={id + "barColor"}>{t.color}</Label>
          <Input id={id + "barColor"} name="barColor" type="color" defaultValue={(style.barColor ?? theme.selection).toLowerCase()}
            className="w-12 cursor-pointer p-1.5" />
        </div>
      </div>
    </section>
    <section aria-labelledby={id + "-lines"} className="space-y-1 border-t pt-3">
      <h3 id={id + "-lines"} className="text-sm font-semibold text-foreground">{t.referenceLines}</h3>
      <ul className="divide-y divide-border">
        {VOLUME_PROFILE_LINES.map((name) => <li key={name} className="flex items-center justify-between gap-3 py-1 text-sm">
          <div className="min-w-0">
            <span className="font-medium text-foreground">{t.line[name]}</span>
            <span className="text-secondary-text">{` · ${t.lineDescription[name]}`}</span>
          </div>
          <div className="flex shrink-0 items-center gap-4">
            <VolumeProfileLineEditor name={name} initial={style[name]} defaultColor={name === "poc" ? theme.selection : theme.text} />
            <Label className="flex min-h-10 cursor-pointer items-center gap-2 whitespace-nowrap">
              <input name={name + "-visible"} type="checkbox" className="h-4 w-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
                defaultChecked={style[name].visible} aria-label={t.showLine(t.line[name])} />
              {t.show}
            </Label>
          </div>
        </li>)}
      </ul>
    </section>
    {error && <p id={errorId} role="alert" className="text-sm text-destructive">{t.invalidStyle}</p>}
  </div>;
}

export function FixedVolumeProfileSettings({ style, onClose, onSave }: {
  style: VolumeProfileStyle; onClose: () => void; onSave: (style: VolumeProfileStyle) => Promise<boolean>;
}) {
  const [invalid, setInvalid] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  return <Dialog open title={t.fixedSettings} className="max-w-xl" contentClassName="flex flex-col overflow-hidden p-0"
    onClose={() => { if (!saving) onClose(); }}>
    <form className="flex min-h-0 flex-1 flex-col" noValidate onSubmit={async (event) => {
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
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        <fieldset className="min-w-0" disabled={saving}><VolumeProfileStyleFields style={style} error={invalid} /></fieldset>
        {saveError && <p role="alert" className="text-sm text-destructive">{copy.marketReplay.drawingSaveError}</p>}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-4">
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>{copy.common.cancel}</Button>
        <Button type="submit" disabled={saving}>{saving ? copy.marketReplay.drawingSaving : t.applyStyle}</Button>
      </div>
    </form>
  </Dialog>;
}
