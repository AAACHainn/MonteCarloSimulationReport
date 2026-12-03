"use client";

import { useState } from "react";
import { ChartCandlestick, Spline } from "lucide-react";
import { anchoredVwapStyleSchema, type AnchoredVwapDrawing, type AnchoredVwapStyle } from "@/lib/market-replay/chart-drawings";
import { LineSettingsDialog, type LineDrawingStyle } from "./line-settings-dialog";
import type { useAnchoredVwapPreferences } from "./use-anchored-vwap-preferences";

export function AnchoredVwapIcon() {
  return <span aria-hidden="true" className="relative block h-[18px] w-[18px] shrink-0">
    <ChartCandlestick className="absolute right-0 top-0 h-4 w-4" />
    <Spline className="absolute bottom-0 left-0 h-3 w-3" />
  </span>;
}

export function AnchoredVwapSettings({ drawing, anchoredVwap, onSave, onClose }: {
  drawing: AnchoredVwapDrawing; anchoredVwap: ReturnType<typeof useAnchoredVwapPreferences>;
  onSave: (style: AnchoredVwapStyle) => Promise<boolean>; onClose: () => void;
}) {
  const [draft, setDraft] = useState<LineDrawingStyle | null>(drawing.style);
  const { preferences, setPreferences } = anchoredVwap;
  if (!draft) return null;
  return <LineSettingsDialog drawing={drawing} draft={draft} onDraftChange={setDraft}
    templates={preferences.templates} onTemplatesChange={(_, edit) => {
      if ("remove" in edit) {
        setPreferences(current => ({ ...current, templates: current.templates.filter(template => template.id !== edit.remove) }));
        return;
      }
      const { id, name, style } = edit.upsert;
      const parsed = anchoredVwapStyleSchema.safeParse(style);
      if (!parsed.success) return;
      setPreferences(current => {
        const existing = current.templates.find(template => template.id === id
          || template.name.toLocaleLowerCase("zh-CN") === name.toLocaleLowerCase("zh-CN"));
        const value = { id: existing?.id ?? id, name, style: parsed.data };
        const templates = existing ? current.templates.map(template => template.id === existing.id ? value : template)
          : current.templates.length < 50 ? [...current.templates, value] : current.templates;
        return { ...current, templates };
      });
    }}
    onSave={async style => {
      const parsed = anchoredVwapStyleSchema.safeParse(style);
      if (!parsed.success || !await onSave(parsed.data)) return false;
      setPreferences(current => ({ ...current, defaultStyle: parsed.data }));
      return true;
    }} onClose={onClose} />;
}
