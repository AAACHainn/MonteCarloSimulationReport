"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cmeEquityIndexRoot } from "@/lib/market-replay/chart-sessions";
import { defaultVolumeProfilePreferences, parseVolumeProfilePreferences, type VolumeProfilePreferences } from "@/lib/market-replay/volume-profile";

export function useVolumeProfilePreferences(dataset: { id: string; symbol?: string }, pane: number) {
  const key = `market-replay-volume-profile-v1:${dataset.id}:${pane}`;
  const cme = cmeEquityIndexRoot(dataset.symbol ?? "") !== null;
  const preset = useMemo(() => defaultVolumeProfilePreferences(cme), [cme]);
  const [stored, setStored] = useState<{ key: string; value: VolumeProfilePreferences } | null>(null);
  useEffect(() => {
    let raw = null;
    try { raw = window.localStorage.getItem(key); } catch { /* Browser storage is optional. */ }
    setStored({ key, value: parseVolumeProfilePreferences(raw, cme) });
  }, [key, cme]);
  const onChange = useCallback((value: VolumeProfilePreferences) => {
    setStored({ key, value });
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep current-page settings. */ }
  }, [key]);
  return { value: stored?.key === key ? stored.value : preset, onChange };
}
