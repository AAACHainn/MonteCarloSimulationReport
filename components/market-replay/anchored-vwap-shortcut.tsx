"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { copy } from "@/lib/i18n";
import { drawingShortcutConflict, drawingTemplateShortcut, formatDrawingTemplateShortcut,
  sameDrawingTemplateShortcut, type DrawingTemplateShortcut } from "@/lib/market-replay/drawing-template-shortcuts";
import { useDrawingTemplateBindings } from "./use-drawing-template-bindings";
import { useReplayShortcuts } from "./use-replay-shortcuts";
import { recordDrawingShortcut } from "./drawing-shortcut-recorder";

const t = copy.marketReplay.anchoredVwap;
const key = "market-replay-anchored-vwap-shortcut-v1";
const standard: DrawingTemplateShortcut = { code: "KeyV", shiftKey: true, ctrlKey: false, altKey: false, metaKey: false };
let stored: DrawingTemplateShortcut | null = standard;
const listeners = new Set<() => void>();
let initialized = false;
function snapshot() {
  if (!initialized && typeof window !== "undefined") { initialized = true; read(); }
  return stored;
}
function read() {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw === null ? standard : JSON.parse(raw);
    if (parsed === null) { stored = null; return; }
    const candidate = parsed as DrawingTemplateShortcut;
    stored = candidate && typeof candidate.code === "string" &&
      [candidate.shiftKey, candidate.metaKey, candidate.altKey, candidate.ctrlKey].every(value => typeof value === "boolean")
      ? drawingTemplateShortcut({ key: "", ...candidate }) ?? standard : standard;
  } catch { /* The in-memory preference remains available. */ }
}
function subscribe(listener: () => void) {
  const change = (event: StorageEvent) => {
    if (event.key === key || event.key === null) { read(); listener(); }
  };
  listeners.add(listener);
  window.addEventListener("storage", change);
  return () => { listeners.delete(listener); window.removeEventListener("storage", change); };
}
function save(value: DrawingTemplateShortcut | null) {
  stored = value;
  let persisted = true;
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { persisted = false; }
  listeners.forEach(listener => listener());
  return persisted;
}
const serverSnapshot = () => standard;

export function useAnchoredVwapShortcut() {
  const preferred = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const bindings = useDrawingTemplateBindings();
  const { platform } = useReplayShortcuts();
  const taken = (shortcut: DrawingTemplateShortcut) => Boolean(drawingShortcutConflict(shortcut, platform)
    || Object.values(bindings).some(group => Object.values(group).some(value => sameDrawingTemplateShortcut(value, shortcut))));
  const occupied = Boolean(preferred && taken(preferred));
  return { preferred, occupied, effective: occupied ? null : preferred, taken, platform };
}

export function AnchoredVwapShortcutButton() {
  const { effective, occupied, taken, platform } = useAnchoredVwapShortcut();
  const [open, setOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState("");
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef(taken); latest.current = taken;
  useEffect(() => () => stop.current?.(), []);
  function cancelRecording() { stop.current?.(); stop.current = null; setRecording(false); }
  function change(shortcut: DrawingTemplateShortcut | null) {
    cancelRecording();
    setStatus(save(shortcut) ? "" : t.localOnly);
  }
  return <>
    <Button size="icon" variant="ghost" type="button" aria-label={t.shortcut} title={t.shortcut}
      onClick={() => { setOpen(true); setStatus(""); }}>
      <Keyboard className="h-4 w-4" aria-hidden="true" />
    </Button>
    <Dialog open={open} title={t.shortcut} className="max-w-sm" onClose={() => { cancelRecording(); setOpen(false); }}>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" aria-pressed={recording} onClick={() => {
          cancelRecording(); setStatus(""); setRecording(true);
          stop.current = recordDrawingShortcut(event => {
            const shortcut = drawingTemplateShortcut(event);
            if (!shortcut || event.getModifierState?.("AltGraph")) return;
            if (latest.current(shortcut)) { setStatus(t.occupied); return; }
            change(shortcut);
          }, () => { stop.current = null; setRecording(false); });
        }}>{recording ? t.record : effective ? formatDrawingTemplateShortcut(effective, platform) : t.record}</Button>
        <Button type="button" variant="ghost" onClick={() => change(null)}>{t.disabled}</Button>
        <Button type="button" variant="ghost" onClick={() => change(standard)}>{t.reset}</Button>
      </div>
      {(status || occupied) && <p role="status" className="mt-2 text-sm text-muted-foreground">{status || t.occupied}</p>}
    </Dialog>
  </>;
}
