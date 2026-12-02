import { NextResponse } from "next/server";
import { copy } from "@/lib/i18n";
import { volumeProfileQuerySchema } from "@/lib/market-replay/volume-profile";
import { getVolumeProfile } from "@/lib/market-replay/volume-profile-server";
import { withReplaySessionRoute } from "@/lib/replay-sessions/scope";
import { replayDatabaseQueryCount } from "@/lib/db";
import { attachReplayDiagnostics } from "@/lib/market-replay/server-diagnostics";

export const GET = withReplaySessionRoute(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const startedAt = performance.now();
  const queryStart = replayDatabaseQueryCount();
  const { id } = await context.params;
  const parsed = volumeProfileQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: copy.marketReplay.volumeProfile.invalid }, { status: 400 });
  const result = await getVolumeProfile(id, request.headers.get("X-Replay-Projection"), parsed.data.displaySession,
    parsed.data.revealedSequence, parsed.data, parsed.data.rows);
  const response = NextResponse.json(result.response, { headers: {
    "Cache-Control": "private, no-store",
    "X-Replay-Source-Rows": String(result.sourceRows), "X-Volume-Profile-Cache": result.cache,
  } });
  return attachReplayDiagnostics(response, { startedAt, queryStart, strategy: "volume-profile",
    phases: { vp_read: result.readMs, vp_compute: result.computeMs } });
}, { diagnostics: true });
