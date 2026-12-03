"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MAX_AVWAP_POINTS, type AnchoredVwapPoint, type AnchoredVwapResponse } from "@/lib/market-replay/anchored-vwap";
import { REPLAY_HISTORY_BAR_LIMIT } from "@/lib/market-replay/types";
import type { AnchoredVwapDrawing } from "@/lib/market-replay/chart-drawings";
import { copy } from "@/lib/i18n";
import type { ReplayChartProps } from "./replay-chart-shared";
import type { useReplayChartCore } from "./use-replay-chart-core";

const t = copy.marketReplay.anchoredVwap;
const MAX_ACTIVE_REQUESTS = 2;
const inFlight = new Map<string, Promise<AnchoredVwapResponse | null>>();
const waitingPanes = new Set<() => void>();
type RecordData = { points: Map<number, AnchoredVwapPoint>; error?: string; attempted: number };

function requestVwap(key: string, url: string, projection: string, body: string) {
  const existing = inFlight.get(key);
  if (existing) return existing;
  if (inFlight.size >= MAX_ACTIVE_REQUESTS) return null;
  const request = fetch(url, { method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Replay-Projection": projection }, body })
    .then(async response => {
      if (response.status === 429) return null;
      const result = await response.json();
      if (response.status === 409 && result.code === "WINDOW_VERSION_CHANGED") return null;
      if (!response.ok) throw new Error(t.failed);
      return result as AnchoredVwapResponse;
    }).finally(() => {
      inFlight.delete(key);
      // Give waiting panes the released slot before the next polling round.
      for (const tick of waitingPanes) {
        if (inFlight.size >= MAX_ACTIVE_REQUESTS) break;
        tick();
      }
    });
  inFlight.set(key, request);
  return request;
}

export function useAnchoredVwapChart(core: ReturnType<typeof useReplayChartCore>, props: ReplayChartProps) {
  const { replaySession, hiddenAfter, visibleBars, chartRef, displaySession, anchoredVwapPrimitiveRef } = core;
  const projection = replaySession?.activeProjectionId;
  const sessionId = replaySession?.id, round = replaySession?.propRoundNumber, randomRound = replaySession?.randomRoundNumber;
  const owned = useRef<Promise<unknown> | null>(null);
  const revealed = Math.min(props.volumeProfileRevealEnd ?? Infinity, props.currentSourceSequence ?? props.volumeProfileRevealEnd ?? -1,
    hiddenAfter?.bar.lastSequence ?? Infinity);
  const scope = JSON.stringify([props.datasetId, props.volumeProfileVersion, replaySession?.id, projection,
    round, randomRound, displaySession, props.displayIntervalSeconds]);
  const drawings = useMemo(() => (props.drawings ?? []).filter((drawing): drawing is AnchoredVwapDrawing => drawing.type === "ANCHORED_VWAP"
    && !drawing.id.startsWith("temporary-") && drawing.geometry.anchor.sourceSequence !== null && drawing.geometry.anchor.sourceSequence <= revealed), [props.drawings, revealed]);
  const enabled = drawings.length > 0;
  const [view, setView] = useState<[number, number] | null>(null);
  const store = useRef({ scope, entries: new Map<number, RecordData>() });
  const [, refresh] = useState(0);
  const latest = useRef({ scope, revealed, epoch: 0, tasks: [] as { anchor: number; samples: number[] }[] });
  const bars = useMemo(() => view ? visibleBars.slice(Math.max(0, view[0] - 2), view[1] + 3) : [], [view, visibleBars]);
  const tasks = useMemo(() => [...new Set(drawings.map(drawing => drawing.geometry.anchor.sourceSequence!))]
    .map(anchor => ({ anchor, samples: bars.filter(bar => bar.lastSequence >= anchor && bar.lastSequence <= revealed).map(bar => bar.lastSequence) }))
    .filter(task => task.samples.length > 0), [bars, drawings, revealed]);
  useLayoutEffect(() => {
    const previous = latest.current;
    latest.current = { scope, revealed, tasks, epoch: previous.epoch + Number(scope !== previous.scope || revealed < previous.revealed) };
    if (store.current.scope !== scope) store.current = { scope, entries: new Map() };
    const active = new Set(drawings.map(drawing => drawing.geometry.anchor.sourceSequence!));
    for (const anchor of store.current.entries.keys()) if (!active.has(anchor)) store.current.entries.delete(anchor);
  }, [scope, revealed, tasks, drawings]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !enabled) return;
    const scale = chart.timeScale();
    const update = () => {
      const range = scale.getVisibleLogicalRange();
      if (!range) return;
      const from = Math.max(0, Math.ceil(range.from - 0.5)), to = Math.min(visibleBars.length - 1, Math.floor(range.to + 0.5));
      setView(current => from > to ? null : current?.[0] === from && current[1] === to ? current : [from, to]);
    };
    update();
    scale.subscribeVisibleLogicalRangeChange(update);
    return () => scale.unsubscribeVisibleLogicalRangeChange(update);
  }, [chartRef, enabled, visibleBars.length, scope]);

  useEffect(() => {
    if (!enabled || !sessionId || !projection) return;
    const query = new URLSearchParams({ replaySessionId: sessionId });
    if (round != null) query.set("propRound", String(round));
    if (randomRound != null) query.set("randomRound", String(randomRound));
    const url = `/api/market-datasets/${encodeURIComponent(props.datasetId)}/bars/anchored-vwap?${query}`;
    let active = true;
    const tick = () => {
      if (!active || owned.current || latest.current.scope !== scope) {
        waitingPanes.delete(tick);
        return;
      }
      const state = latest.current;
      const { entries } = store.current;
      const candidates = [...state.tasks].sort((a, b) => (entries.get(a.anchor)?.attempted ?? 0) - (entries.get(b.anchor)?.attempted ?? 0));
      for (const { anchor, samples } of candidates) {
        const record: RecordData = entries.get(anchor) ?? { points: new Map(), attempted: 0 };
        if (record.error) continue;
        const pending = samples.filter(seq => !record.points.has(seq)).slice(0, MAX_AVWAP_POINTS);
        if (!pending.length) continue;
        const body = JSON.stringify({ anchorSequence: anchor, displaySession, revealedSequence: state.revealed, samples: pending });
        const request = requestVwap(JSON.stringify([scope, body]), url, projection, body);
        if (!request) {
          waitingPanes.add(tick);
          return;
        }
        waitingPanes.delete(tick);
        record.attempted = Date.now();
        entries.set(anchor, record);
        owned.current = request;
        void request.then(result => {
          if (!active || latest.current.scope !== scope || latest.current.epoch !== state.epoch || entries.get(anchor) !== record
            || !latest.current.tasks.some(task => task.anchor === anchor)
            || latest.current.revealed < pending.at(-1)!) return;
          if (!result) return;
          for (const point of result.points) {
            if (point.sequence > latest.current.revealed) continue;
            record.points.delete(point.sequence);
            record.points.set(point.sequence, point);
          }
          for (const seq of record.points.keys()) {
            if (record.points.size <= REPLAY_HISTORY_BAR_LIMIT + MAX_AVWAP_POINTS) break;
            record.points.delete(seq);
          }
          refresh(value => value + 1);
        }).catch(() => {
          if (active && latest.current.scope === scope && latest.current.epoch === state.epoch && entries.get(anchor) === record) {
            record.error = t.failed;
            refresh(value => value + 1);
          }
        }).finally(() => { if (owned.current === request) owned.current = null; });
        return;
      }
      waitingPanes.delete(tick);
    };
    const timer = window.setInterval(tick, 500);
    tick();
    return () => {
      active = false;
      waitingPanes.delete(tick);
      window.clearInterval(timer);
    };
  }, [enabled, projection, sessionId, round, randomRound, scope, props.datasetId, displaySession]);

  const entries = store.current.scope === scope ? store.current.entries : null;
  const curves = drawings.map(drawing => {
    const sequence = drawing.geometry.anchor.sourceSequence!;
    const record = entries?.get(sequence);
    return { drawing, points: bars.filter(bar => bar.lastSequence >= sequence && bar.lastSequence <= revealed).map(bar => {
      const sample = record?.points.get(bar.lastSequence);
      const start = sample?.firstVolumeSequence;
      return { timestamp: bar.timestamp, value: sample?.value ?? null,
        startsCurve: start != null && start >= bar.firstSequence && start <= bar.lastSequence };
    }) };
  });
  useLayoutEffect(() => { anchoredVwapPrimitiveRef.current?.setCurves(curves, props.selectedDrawingId, revealed); });
  const selected = drawings.find(drawing => drawing.id === props.selectedDrawingId)?.geometry.anchor.sourceSequence;
  const selectedRecord = selected == null ? undefined : entries?.get(selected);
  const relevant = tasks.map(task => ({ task, record: entries?.get(task.anchor) }));
  const last = selectedRecord && bars.length ? selectedRecord.points.get(bars.at(-1)!.lastSequence) : undefined;
  return {
    error: relevant.find(({ record }) => record?.error)?.record?.error,
    loading: relevant.some(({ task, record }) => !record?.error && task.samples.some(seq => !record?.points.has(seq))),
    empty: Boolean(last && last.value === null),
    missing: last?.missing ?? 0,
    retry: () => {
      for (const record of entries?.values() ?? []) record.error = undefined;
      refresh(value => value + 1);
    },
  };
}
