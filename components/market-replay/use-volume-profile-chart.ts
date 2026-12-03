"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppearance } from "@/components/appearance-provider";
import { resolveChartTheme } from "@/lib/chart-theme";
import { copy } from "@/lib/i18n";
import { profileDisplayRanges, visibleProfileSessions, volumeProfileValueArea, volumeProfileViewRanges, VOLUME_PROFILE_SESSIONS,
  type ProfileRequest, type ProfileTimeRange, type VolumeProfileResponse } from "@/lib/market-replay/volume-profile";
import type { VolumeProfileStyle } from "@/lib/market-replay/volume-profile-style";
import type { ReplayChartProps } from "./replay-chart-shared";
import type { useReplayChartCore } from "./use-replay-chart-core";

const t = copy.marketReplay.volumeProfile;
const REFRESH_MS = 500;
const RTH_NOTICE_MS = 3_000;
const RTH_NOTICE_FADE_MS = 200;
const MAX_SHARED_REQUESTS = 4;
const MAX_LOCAL_REQUESTS = 2;
const completed = new Map<string, ProfileRecord>();
const inFlight = new Map<string, Promise<VolumeProfileResponse>>();
const areas = new WeakMap<VolumeProfileResponse, Map<number, ReturnType<typeof volumeProfileValueArea>>>();

type Task = { style: VolumeProfileStyle; request: ProfileRequest };
type ProfileRecord = { through: number; response?: VolumeProfileResponse; error?: string };
const requestKey = (scope: string, task: Task) => JSON.stringify([scope, task.request, task.style.rows]);

function areaFor(response: VolumeProfileResponse, percent: number) {
  let cached = areas.get(response);
  if (!cached) { cached = new Map(); areas.set(response, cached); }
  const existing = cached.get(percent);
  if (existing) return existing;
  const area = volumeProfileValueArea(response.rows, response.totalVolume, percent);
  cached.set(percent, area);
  return area;
}

function readProfile(url: string, projection: string, key: string) {
  const pending = inFlight.get(key);
  if (pending) return pending;
  if (inFlight.size >= MAX_SHARED_REQUESTS) return null;
  const request = fetch(url, { cache: "no-store", headers: { "X-Replay-Projection": projection } })
    .then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : t.failed);
      return body as VolumeProfileResponse;
    }).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

function volumeProfileRecordVisible(record: ProfileRecord | undefined, through: number): record is ProfileRecord {
  return Boolean(record && record.through <= through && (record.response?.actual?.lastSequence ?? -1) <= through);
}

export function useVolumeProfileChart(core: ReturnType<typeof useReplayChartCore>, props: ReplayChartProps) {
  const { replaySession, hiddenAfter, visibleBars, chartRef, displaySession, barCountSession, volumeProfilePrimitiveRef } = core;
  const { volumeProfile, volumeProfileRevealEnd, currentSourceSequence, priceTickSize, datasetId } = props;
  const sessionId = replaySession?.id, projectionId = replaySession?.activeProjectionId, propRoundNumber = replaySession?.propRoundNumber, randomRoundNumber = replaySession?.randomRoundNumber;
  const appearance = useAppearance();
  const theme = resolveChartTheme(appearance.mode);
  const revealed = Math.min(volumeProfileRevealEnd ?? Infinity, currentSourceSequence ?? volumeProfileRevealEnd ?? -1,
    hiddenAfter?.bar.lastSequence ?? Infinity);
  const [view, setView] = useState<{ ranges: ProfileTimeRange[]; fromSequence: number; toSequence: number } | null>(null);
  const enabled = Boolean(replaySession && (volumeProfile?.enabled || props.drawings?.some((item) => item.type === "FIXED_VOLUME_PROFILE")));

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !enabled) return;
    const scale = chart.timeScale();
    const update = () => {
      const range = scale.getVisibleLogicalRange();
      const start = range ? Math.max(0, Math.ceil(range.from - 0.5)) : 0;
      const end = range ? Math.min(visibleBars.length - 1, Math.floor(range.to + 0.5)) : -1;
      const first = visibleBars[start];
      const last = visibleBars[end];
      const next = first && last && first.firstSequence <= last.lastSequence ? {
        ranges: volumeProfileViewRanges(visibleBars.slice(start, end + 1)),
        fromSequence: first.firstSequence, toSequence: last.lastSequence,
      } : null;
      setView((current) => current?.fromSequence === next?.fromSequence && current?.toSequence === next?.toSequence
        && JSON.stringify(current?.ranges) === JSON.stringify(next?.ranges) ? current : next);
    };
    update();
    scale.subscribeVisibleLogicalRangeChange(update);
    return () => scale.unsubscribeVisibleLogicalRangeChange(update);
  }, [chartRef, enabled, priceTickSize, visibleBars]);

  const { sessionTasks, outsideRth } = useMemo(() => {
    const dated: Array<{ start: number; task: Task }> = [];
    let outsideRth = false;
    if (!view || !enabled) return { sessionTasks: [], outsideRth };
    if (volumeProfile?.enabled) {
      for (const name of VOLUME_PROFILE_SESSIONS) {
        const { enabled: sessionEnabled, style, ...hours } = volumeProfile[name];
        if (!sessionEnabled) continue;
        const instances = new Map(view.ranges.flatMap((range) => visibleProfileSessions(range, hours)).map((item) => [item.date, item.range]));
        if (displaySession === "RTH" && barCountSession) {
          const end = view.ranges.at(-1)!.end;
          const nearby = visibleProfileSessions({ start: end - 7 * 86_400_000, end }, hours);
          outsideRth ||= nearby.length > 0 && nearby.every(({ range }) => !profileDisplayRanges(range, barCountSession).length);
        }
        for (const [date, range] of instances) {
          if (barCountSession && !profileDisplayRanges(range, barCountSession).length) continue;
          dated.push({ start: range.start, task: { style, request: { kind: "session", date, ...hours } } });
        }
      }
    }
    return { sessionTasks: dated.sort((a, b) => b.start - a.start).map(({ task }) => task), outsideRth };
  }, [barCountSession, displaySession, enabled, view, volumeProfile]);

  const tasks = useMemo(() => {
    const fixed: Task[] = [];
    if (!view || !enabled) return fixed;
    for (const drawing of props.drawings ?? []) {
      if (drawing.type !== "FIXED_VOLUME_PROFILE") continue;
      const fromSequence = drawing.geometry.start.sourceSequence;
      const toSequence = drawing.geometry.end.sourceSequence;
      if (fromSequence === null || toSequence === null || fromSequence > revealed) continue;
      if (drawing.id !== props.selectedDrawingId && (fromSequence > view.toSequence || toSequence < view.fromSequence)) continue;
      fixed.push({ style: drawing.style, request: { kind: "fixed", fromSequence, toSequence } });
    }
    return [...fixed, ...sessionTasks];
  }, [enabled, props.drawings, props.selectedDrawingId, revealed, sessionTasks, view]);

  const scope = JSON.stringify([datasetId, props.volumeProfileVersion, priceTickSize,
    displaySession, sessionId, projectionId, propRoundNumber, randomRoundNumber]);
  const [records, setRecords] = useState<Record<string, ProfileRecord>>({});
  const [retry, setRetry] = useState(0);
  const owned = useRef(new Set<string>()).current;
  const keys = new Set(tasks.map((task) => requestKey(scope, task)));
  const hasTasks = keys.size > 0;
  const latest = useRef({ tasks, keys, records, revealed, scope });
  latest.current = { tasks, keys, records, revealed, scope };

  useEffect(() => {
    if (!sessionId || !projectionId || !hasTasks) return;
    let active = true;
    const refresh = () => {
      const state = latest.current;
      if (state.scope !== scope) return;
      const candidates = state.tasks.map((task) => {
        const base = requestKey(scope, task);
        const through = task.request.kind === "fixed" ? Math.min(state.revealed, task.request.toSequence) : state.revealed;
        const record = state.records[base];
        const known = volumeProfileRecordVisible(record, through) ? record : undefined;
        return { task, base, through, known };
      }).sort((a, b) => (a.known?.through ?? -1) - (b.known?.through ?? -1));
      for (const { task, base, through, known } of candidates) {
        if (owned.size >= MAX_LOCAL_REQUESTS) break;
        if (through < 0) continue;
        if (owned.has(base) || (known && (known.error || known.through === through || !known.response?.developing))) continue;
        const done = completed.get(base);
        if (volumeProfileRecordVisible(done, through)) {
          setRecords((current) => current[base] === done ? current : { ...current, [base]: done });
          continue;
        }
        const query = new URLSearchParams({ displaySession, replaySessionId: sessionId,
          revealedSequence: String(through), rows: String(task.style.rows) });
        if (propRoundNumber !== undefined) query.set("propRound", String(propRoundNumber));
        if (randomRoundNumber !== undefined) query.set("randomRound", String(randomRoundNumber));
        Object.entries(task.request).forEach(([name, value]) => query.set(name, String(value)));
        const pending = readProfile(`/api/market-datasets/${encodeURIComponent(datasetId)}/bars/volume-profile?${query}`,
          projectionId, JSON.stringify([base, through]));
        if (!pending) continue;
        owned.add(base);
        const publish = (record: ProfileRecord) => {
          if (!active || latest.current.scope !== scope || latest.current.revealed < through || !latest.current.keys.has(base)) return;
          setRecords((current) => {
            if (!latest.current.keys.has(base) || latest.current.revealed < through) return current;
            return { ...Object.fromEntries(Object.entries(current).filter(([key]) => latest.current.keys.has(key))), [base]: record };
          });
        };
        void pending.then((response) => {
          const record = { through, response };
          if (!response.developing) {
            completed.delete(base);
            completed.set(base, record);
            if (completed.size > 256) completed.delete(completed.keys().next().value!);
          }
          publish(record);
        }, (reason: unknown) => publish({ through, error: reason instanceof Error ? reason.message : t.failed }))
          .finally(() => owned.delete(base));
      }
    };
    const initial = window.setTimeout(refresh, 120);
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => { active = false; window.clearTimeout(initial); window.clearInterval(timer); };
  }, [datasetId, displaySession, hasTasks, owned, projectionId, propRoundNumber, randomRoundNumber, retry, scope, sessionId]);

  const { graphics, error, fixedOutsideRth } = useMemo(() => {
    const graphics = [];
    let error: string | undefined;
    let fixedOutsideRth = false;
    for (const task of tasks) {
      const through = task.request.kind === "fixed" ? Math.min(revealed, task.request.toSequence) : revealed;
      const record = records[requestKey(scope, task)];
      if (!volumeProfileRecordVisible(record, through)) continue;
      error ??= record.error;
      const response = record.response;
      if (task.request.kind === "fixed" && response?.outsideDisplaySession) fixedOutsideRth = true;
      if (!response?.rows.length) continue;
      const area = areaFor(response, task.style.valueAreaPercent);
      graphics.push({ response, style: task.style, low: area.lower, high: area.upper });
    }
    return { graphics, error, fixedOutsideRth };
  }, [tasks, revealed, records, scope]);
  useLayoutEffect(() => {
    volumeProfilePrimitiveRef.current?.setProfiles(visibleBars, graphics, theme, revealed);
  }, [graphics, revealed, theme, visibleBars, volumeProfilePrimitiveRef]);

  const noticeScope = outsideRth || fixedOutsideRth ? scope : null;
  const [notice, setNotice] = useState<{ scope: string; phase: "visible" | "fading" } | null>(null);
  useEffect(() => {
    if (!noticeScope) { setNotice(null); return; }
    setNotice({ scope: noticeScope, phase: "visible" });
    const fade = window.setTimeout(() => setNotice({ scope: noticeScope, phase: "fading" }), RTH_NOTICE_MS);
    const dismiss = window.setTimeout(() => setNotice(null), RTH_NOTICE_MS + RTH_NOTICE_FADE_MS);
    return () => { window.clearTimeout(fade); window.clearTimeout(dismiss); };
  }, [noticeScope]);

  return { error, outsideRthNotice: notice?.scope === noticeScope ? notice.phase : null, retry: () => {
    setRecords((current) => Object.fromEntries(Object.entries(current).filter(([, record]) => !record.error)));
    setRetry((current) => current + 1);
  } };
}
