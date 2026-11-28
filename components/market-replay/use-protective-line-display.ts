"use client";

import { useSyncExternalStore } from "react";

export const PROTECTIVE_LINE_DISPLAY_KEY = "market-replay-protective-line-display-v1";
const defaults = { quantity: true, risk: true, difference: true, amount: true };
export type ProtectiveLineDisplay = typeof defaults;
export type ProtectiveDisplayField = keyof ProtectiveLineDisplay;

let display = defaults;
const listeners = new Set<() => void>();

function readDisplay() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(PROTECTIVE_LINE_DISPLAY_KEY) ?? "null") as Partial<ProtectiveLineDisplay> | null;
    display = {
      quantity: stored?.quantity !== false,
      risk: stored?.risk !== false,
      difference: stored?.difference !== false,
      amount: stored?.amount !== false,
    };
  } catch (error) {
    if (error instanceof SyntaxError) display = defaults;
  }
}

function onStorage(event: StorageEvent) {
  if (event.key !== null && event.key !== PROTECTIVE_LINE_DISPLAY_KEY) return;
  readDisplay();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    readDisplay();
    window.addEventListener("storage", onStorage);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function setProtectiveDisplayField(field: ProtectiveDisplayField, visible: boolean) {
  display = { ...display, [field]: visible };
  try { window.localStorage.setItem(PROTECTIVE_LINE_DISPLAY_KEY, JSON.stringify(display)); } catch { /* Keep the current browser view usable. */ }
  listeners.forEach((listener) => listener());
}

export function useProtectiveLineDisplay() {
  return useSyncExternalStore(subscribe, () => display, () => defaults);
}
