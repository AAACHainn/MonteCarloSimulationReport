"use client";

import { useSyncExternalStore } from "react";
import { parseAnchoredVwapPreferences } from "@/lib/market-replay/chart-drawings";

const STORAGE_KEY = "market-replay-anchored-vwap-preferences-v1";
const defaults = parseAnchoredVwapPreferences(null);
type Preferences = typeof defaults;
let preferences = defaults;
let stored: string | null | undefined;
const listeners = new Set<() => void>();

function readPreferences() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw !== stored) {
      preferences = parseAnchoredVwapPreferences(raw);
      stored = raw;
    }
  } catch { /* Keep the current in-memory preferences. */ }
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  const previous = preferences;
  readPreferences();
  if (preferences !== previous) listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener("storage", onStorage);
    readPreferences();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

function setPreferences(update: (current: Preferences) => Preferences) {
  readPreferences();
  preferences = update(preferences);
  try {
    const raw = JSON.stringify(preferences);
    window.localStorage.setItem(STORAGE_KEY, raw);
    stored = raw;
  } catch { /* Preferences remain usable during this page session. */ }
  listeners.forEach(listener => listener());
}

const getSnapshot = () => preferences;
const getServerSnapshot = () => defaults;

export function useAnchoredVwapPreferences() {
  return { preferences: useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), setPreferences };
}
