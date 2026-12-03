"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, type ReactNode } from "react";
import { DrawingHistory } from "@/lib/market-replay/drawing-history";
import { drawingPaneHeader } from "@/lib/market-replay/drawing-pane";
import type { ReplaySessionSummary } from "@/lib/replay-sessions/types";
import { useAiPageScope } from "@/components/ai/page-context";

const Context = createContext<ReplaySessionSummary | null>(null);
const DrawingHistoryContext = createContext<DrawingHistory | null>(null);
const DrawingPaneContext = createContext(1);
export function ReplayDrawingPaneProvider({ pane, children }: { pane: number; children: ReactNode }) {
  const session = useReplaySession();
  const history = useMemo(() => new DrawingHistory(`${session?.id}:${session?.activeProjectionId}:${pane}`),
    [session?.id, session?.activeProjectionId, pane]);
  return <DrawingPaneContext.Provider value={pane}><DrawingHistoryContext.Provider value={history}>
    {children}
  </DrawingHistoryContext.Provider></DrawingPaneContext.Provider>;
}
export const useDrawingHistory = () => useContext(DrawingHistoryContext);
export function ReplaySessionProvider({ session, children, includeCurrentChart = false }: { session: ReplaySessionSummary; children: ReactNode; includeCurrentChart?: boolean }) {
  const drawingHistory = useMemo(() => new DrawingHistory(`${session.id}:${session.activeProjectionId}`), [session.id, session.activeProjectionId]);
  const register = useAiPageScope()?.register, owner = useId();
  useEffect(() => {
    register?.("page", owner, { replaySessionId: session.id, projectionId: session.activeProjectionId, sessionName: session.name, includeCurrentChart });
    return () => register?.("page", owner, null);
  }, [register, owner, session.id, session.activeProjectionId, session.name, includeCurrentChart]);
  return <Context.Provider value={session}><DrawingHistoryContext.Provider value={drawingHistory}>{children}</DrawingHistoryContext.Provider></Context.Provider>;
}
export const useReplaySession = () => useContext(Context);

export function replaySessionUrl(url: string, replaySessionId?: string, propRoundNumber?: number, randomRoundNumber?: number) {
  if (!replaySessionId || !/^\/api\/market-datasets\/[^/]+\/(progress|paper-session|paper-journal|replay|drawings)(\/|\?|$)/.test(url)) return url;
  const parsed = new URL(url, "http://localhost");
  parsed.searchParams.set("replaySessionId", replaySessionId);
  if (propRoundNumber !== undefined) parsed.searchParams.set("propRound", String(propRoundNumber));
  if (randomRoundNumber !== undefined && !parsed.searchParams.has("randomRound")) parsed.searchParams.set("randomRound", String(randomRoundNumber));
  return parsed.pathname + parsed.search;
}
export function useReplaySessionUrl() {
  const session = useReplaySession();
  return useCallback((url: string) => replaySessionUrl(url, session?.id, session?.propRoundNumber, session?.randomRoundNumber), [session]);
}
export function useReplayFetch(): typeof fetch {
  const session = useReplaySession();
  const drawingHistory = useDrawingHistory();
  const pane = useContext(DrawingPaneContext);
  return useCallback((input: RequestInfo | URL, init?: RequestInit) => {
    let url = typeof input === "string" ? replaySessionUrl(input, session?.id, session?.propRoundNumber, session?.randomRoundNumber) : input;
    const headers = new Headers(init?.headers);
    if (session?.mode === "RANDOM_TRAINING" && typeof url === "string" && /^\/api\/market-datasets\/[^/]+\/bars\/window\?/.test(url)) {
      const request = new URL(url, "http://localhost");
      request.searchParams.set("randomSessionId", session.id);
      if (session.randomRoundNumber) request.searchParams.set("randomRound", String(session.randomRoundNumber));
      url = request.pathname + request.search;
      headers.set("X-Replay-Projection", session.activeProjectionId);
    }
    if (pane !== 1 && typeof url === "string" && /^\/api\/market-datasets\/[^/]+\/drawings(?:[/?]|$)/.test(url)) {
      headers.set(drawingPaneHeader, String(pane));
    }
    if (session && typeof url === "string" && url.includes("replaySessionId=")) {
      headers.set("X-Replay-Projection", session.activeProjectionId);
    }
    return drawingHistory ? drawingHistory.observe(globalThis.fetch, url, { ...init, headers }) : globalThis.fetch(url, { ...init, headers });
  }, [session, drawingHistory, pane]);
}
