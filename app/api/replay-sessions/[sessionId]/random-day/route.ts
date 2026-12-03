import { NextResponse } from "next/server";
import { copy } from "@/lib/i18n";
import { nextRandomRound, nextRandomRoundSchema } from "@/lib/replay-sessions/random-training";
import { loadReplayScope, replayErrorResponse, runWithReplayScope } from "@/lib/replay-sessions/scope";

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  try {
    const parsed = nextRandomRoundSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: copy.replaySessions.invalid }, { status: 400 });
    const scope = await loadReplayScope((await params).sessionId);
    return NextResponse.json(await runWithReplayScope(scope, () => nextRandomRound(parsed.data)));
  } catch (error) { return replayErrorResponse(error); }
}
