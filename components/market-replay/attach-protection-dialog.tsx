"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copy } from "@/lib/i18n";
import { isPriceOnTick, snapPriceToTick } from "@/lib/market-replay/price-ticks";
import type { ProtectivePriceField } from "@/lib/paper-trading/protective-orders";

export function AttachProtectionDialog({ field, isValidPrice, priceTickSize, busy, error, onSave, onClose }: {
  field: ProtectivePriceField;
  isValidPrice?: (price: number) => boolean;
  priceTickSize: number;
  busy: boolean;
  error: string | null;
  onSave: (price: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const submitting = useRef(false);
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const title = copy.paperTrading.attachProtection(field === "stopLoss" ? "SL" : "TP");

  async function save() {
    if (!isValidPrice || busy || submitting.current) return;
    const value = Number(price);
    if (!isValidPrice(value)) { setLocalError(copy.paperTrading.invalidBracket); return; }
    if (!isPriceOnTick(value, priceTickSize)) { setLocalError(copy.paperTrading.priceNotOnTick); return; }
    submitting.current = true;
    setSaving(true);
    setLocalError(null);
    try {
      if (await onSave(snapPriceToTick(value, priceTickSize))) onClose();
      else setLocalError(copy.paperTrading.requestFailed);
    } catch { setLocalError(copy.paperTrading.requestFailed); }
    finally { submitting.current = false; setSaving(false); }
  }

  return <Dialog open title={title} className="max-w-md" onClose={() => { if (!submitting.current && !busy) onClose(); }}>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }} noValidate>
      <div className="space-y-2">
        <Label htmlFor={id}>{field === "stopLoss" ? copy.paperTrading.stopLoss : copy.paperTrading.takeProfit}</Label>
        <Input id={id} type="number" min={priceTickSize} step={priceTickSize} value={price} disabled={!isValidPrice || busy || saving}
          onChange={event => { setPrice(event.target.value); setLocalError(null); }} aria-describedby={id + "-error"} />
      </div>
      <p id={id + "-error"} role="alert" className="text-sm text-red-700 dark:text-negative">
        {!isValidPrice ? copy.paperTrading.attachProtectionUnavailable : error ?? localError}
      </p>
      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" disabled={busy || saving} onClick={onClose}>{copy.common.cancel}</Button>
        <Button type="submit" disabled={!isValidPrice || busy || saving}>{saving ? copy.paperTrading.submitting : copy.paperTrading.save}</Button>
      </div>
    </form>
  </Dialog>;
}
