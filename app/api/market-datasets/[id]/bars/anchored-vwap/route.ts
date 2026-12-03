import { NextResponse } from "next/server";
import { copy } from "@/lib/i18n";
import { withReplaySessionRoute } from "@/lib/replay-sessions/scope";
import { anchoredVwapQuery } from "@/lib/market-replay/anchored-vwap";
import { readAnchoredVwap } from "@/lib/market-replay/anchored-vwap-server";
import { replayDatabaseQueryCount } from "@/lib/db";
import { attachReplayDiagnostics } from "@/lib/market-replay/server-diagnostics";

export const POST = withReplaySessionRoute(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const startedAt = performance.now(), queryStart = replayDatabaseQueryCount();
  const { id } = await context.params;
  const parsed = anchoredVwapQuery.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: copy.marketReplay.anchoredVwap.invalid }, { status: 400 });
  const result = await readAnchoredVwap(id, request.headers.get("X-Replay-Projection"), parsed.data);
  const response = NextResponse.json(result.response, { headers: {
    "Cache-Control": "private, no-store", "X-Replay-Source-Rows": String(result.rows),
    "X-AVWAP-Cache-Hits": String(result.cacheHits),
  } });
  return attachReplayDiagnostics(response, { startedAt, queryStart, strategy: "anchored-vwap",
    phases: { avwap_read: result.readMs, avwap_compute: result.computeMs } });
}, { diagnostics: true });
