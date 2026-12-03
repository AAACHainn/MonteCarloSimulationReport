import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_AVWAP_STYLE, type AnchoredVwapDrawing } from "@/lib/market-replay/chart-drawings";
import { AnchoredVwapSettings } from "./anchored-vwap-settings";
import { useAnchoredVwapPreferences } from "./use-anchored-vwap-preferences";

const store = vi.hoisted(() => ({ subscribe: null as ((listener: () => void) => () => void) | null }));
vi.mock("react", async original => ({
  ...await original<object>(),
  useState: (initial: unknown) => [initial, vi.fn()],
  useSyncExternalStore: (subscribe: typeof store.subscribe, read: () => unknown) => {
    store.subscribe = subscribe;
    return read();
  },
}));
vi.mock("./line-settings-dialog", () => ({ LineSettingsDialog: () => null }));
afterEach(() => vi.unstubAllGlobals());

it("keeps templates added by another tab when an already open settings dialog saves", () => {
  const key = "market-replay-anchored-vwap-preferences-v1";
  const external = { id: "1749a71c-1974-4164-9f22-36f4a8f4e3fa", name: "另一个标签页", style: DEFAULT_AVWAP_STYLE };
  const local = { id: "f4ee279f-7a8a-4969-9548-338f0952c8a9", name: "当前标签页", style: DEFAULT_AVWAP_STYLE };
  const storage = new Map<string, string>();
  const events = new EventTarget();
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", Object.assign(events, { localStorage: {
    getItem: (name: string) => storage.get(name) ?? null,
    setItem: (name: string, value: string) => storage.set(name, value),
  } }));
  const timestamp = "2026-06-08T00:00:00Z";
  const drawing: AnchoredVwapDrawing = { id: "vwap", type: "ANCHORED_VWAP", datasetId: "market", createdAt: timestamp, updatedAt: timestamp,
    geometry: { anchor: { sourceSequence: 0, timestamp, price: 99 } }, style: DEFAULT_AVWAP_STYLE };
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const renderPreferences = () => useAnchoredVwapPreferences();
  const original = renderPreferences();
  const updated = vi.fn();
  const unsubscribe = store.subscribe!(updated);
  try {
    expect(storage.has(key)).toBe(false);
    const dialog = AnchoredVwapSettings({ drawing, anchoredVwap: original, onClose: vi.fn(), onSave: vi.fn() })!;
    storage.set(key, JSON.stringify({ ...original.preferences, templates: [external] }));
    events.dispatchEvent(Object.assign(new Event("storage"), { key }));
    expect(updated).toHaveBeenCalledOnce();
    expect(renderPreferences().preferences.templates).toEqual([external]);

    dialog.props.onTemplatesChange([local], { upsert: local });
    expect(JSON.parse(storage.get(key)!).templates).toEqual([external, local]);
  } finally {
    unsubscribe();
  }
});
