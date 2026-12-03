"use client";

import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DateTimePicker, type DateTimePickerHandle } from "@/components/ui/date-time-picker";
import { copy } from "@/lib/i18n";

export function ReplayStartDialog({
  open,
  value,
  minimum,
  maximum,
  timezone,
  busy,
  error,
  onChange,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel,
  children,
  randomStart = false,
}: {
  open: boolean;
  value: string;
  minimum: string;
  maximum: string;
  timezone: string;
  busy: boolean;
  error: string | null;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: (value: string) => void;
  title?: string;
  description?: string;
  confirmLabel?: string;
  children?: ReactNode;
  randomStart?: boolean;
}) {
  const pickerRef = useRef<DateTimePickerHandle>(null);
  const firstAvailableDate = <Button type="button" variant="secondary" disabled={busy} onClick={() => onChange(minimum)}>{copy.marketReplay.firstAvailableDate}</Button>;
  return (
    <Dialog
      open={open}
      title={title ?? copy.marketReplay.selectReplayDate}
      description={description ?? copy.marketReplay.selectReplayDateDescription}
      className="max-w-sm"
      onClose={() => { if (!busy) onCancel(); }}
    >
      <form className="space-y-4" noValidate onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (randomStart) { onConfirm(""); return; }
        const selected = pickerRef.current?.validate();
        if (selected) onConfirm(selected);
      }}>
        {children}
        {randomStart ? <p className="text-sm text-secondary-text">{copy.replaySessions.randomStart}</p> : <>
          <DateTimePicker ref={pickerRef} value={value} minimum={minimum} maximum={maximum} disabled={busy} onChange={onChange} />
          <div className="flex justify-center">{firstAvailableDate}</div>
          <p className="text-center text-xs text-slate-500 dark:text-muted-foreground">{timezone} · {minimum.replace("T", " ")} – {maximum.replace("T", " ")}</p>
        </>}
        {error ? <p role="alert" className="text-sm text-red-600 dark:text-negative">{error}</p> : null}
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{copy.common.cancel}</Button>
          <Button type="submit" disabled={busy}>{busy ? copy.marketReplay.selectingReplayDate : confirmLabel ?? copy.marketReplay.selectReplayDateConfirm}</Button>
        </div>
      </form>
    </Dialog>
  );
}
