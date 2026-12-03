import type { MarketDataset } from "@prisma/client";
import { copy } from "@/lib/i18n";
import { serverRevealBound } from "@/lib/market-replay/volume-profile-server";
import { loadRandomRoundScope, loadReplayScope, ReplaySessionError } from "./scope";

/** Window limits come from the selected round, never another round's progress. */
export async function randomWindowEnd(request: Request, dataset: MarketDataset) {
  const params = new URL(request.url).searchParams;
  const id = params.get("randomSessionId");
  if (!id) return Infinity;
  const active = await loadReplayScope(id, dataset.id);
  const number = params.get("randomRound");
  const scope = number === null ? active : await loadRandomRoundScope(active, Number(number));
  if (scope.mode !== "RANDOM_TRAINING" || scope.randomRoundNumber === 0 || scope.projectionId !== request.headers.get("X-Replay-Projection")) {
    throw new ReplaySessionError("SESSION_CONFLICT", 409, copy.replaySessions.conflict);
  }
  return serverRevealBound(dataset, scope);
}
