import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultVolumeProfilePreferences, type VolumeProfileResponse } from "@/lib/market-replay/volume-profile";
import { DEFAULT_VOLUME_PROFILE_STYLE } from "@/lib/market-replay/volume-profile-style";
import { useVolumeProfileChart } from "./use-volume-profile-chart";

const hook = vi.hoisted(() => ({
  cursor: 0,
  slots: new Map<number, unknown>(),
  effects: new Map<number, { deps: unknown[]; cleanup?: () => void }>(),
  pending: [] as Array<() => void>,
}));
vi.mock("@/components/appearance-provider", () => ({ useAppearance: () => ({ mode: "light" }) }));
vi.mock("react", () => {
  function effect(work: () => (() => void) | undefined, deps: unknown[]) {
    const id = hook.cursor++;
    const previous = hook.effects.get(id);
    if (previous && deps.every((value, index) => Object.is(value, previous.deps[index]))) return;
    hook.pending.push(() => { previous?.cleanup?.(); hook.effects.set(id, { deps, cleanup: work() }); });
  }
  return {
    useMemo: (work: () => unknown) => work(),
    useEffect: effect,
    useLayoutEffect: effect,
    useRef: (initial: unknown) => {
      const id = hook.cursor++;
      if (!hook.slots.has(id)) hook.slots.set(id, { current: initial });
      return hook.slots.get(id);
    },
    useState: (initial: unknown) => {
      const id = hook.cursor++;
      if (!hook.slots.has(id)) hook.slots.set(id, initial);
      return [hook.slots.get(id), (next: unknown) => {
        hook.slots.set(id, typeof next === "function" ? next(hook.slots.get(id)) : next);
      }];
    },
  };
});

beforeEach(() => {
  hook.slots.clear();
  hook.effects.clear();
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
});
afterEach(() => {
  hook.effects.forEach(({ cleanup }) => cleanup?.());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(datasetId: string) {
  const scale = { getVisibleLogicalRange: () => ({ from: 0, to: 0 }),
    subscribeVisibleLogicalRangeChange: vi.fn(), unsubscribeVisibleLogicalRangeChange: vi.fn() };
  const setProfiles = vi.fn();
  const core = {
    replaySession: { id: "session", activeProjectionId: "projection" }, displaySession: "ETH",
    visibleBars: [{ timestamp: "2026-06-08T00:00:00Z", bucketEnd: "2026-06-09T00:00:00Z", firstSequence: 0, lastSequence: 10 }],
    chartRef: { current: { timeScale: () => scale } }, volumeProfilePrimitiveRef: { current: { setProfiles } },
  } as unknown as Parameters<typeof useVolumeProfileChart>[0];
  const volumeProfile = defaultVolumeProfilePreferences(false);
  volumeProfile.enabled = volumeProfile.asia.enabled = volumeProfile.europe.enabled = true;
  volumeProfile.asia.style.rows = 32;
  volumeProfile.europe.style.rows = 24;
  const props = { volumeProfile, currentSourceSequence: 10, priceTickSize: 0.25, datasetId } as Parameters<typeof useVolumeProfileChart>[1];
  const requests: Array<{ rows: number; through: number; respond: (overrides?: Partial<VolumeProfileResponse>) => void }> = [];
  vi.stubGlobal("fetch", (path: string) => new Promise<Response>((resolve) => {
    const query = new URL(path, "http://localhost").searchParams;
    const through = Number(query.get("revealedSequence"));
    requests.push({ rows: Number(query.get("rows")), through, respond: (overrides) => resolve(Response.json({
      rows: [{ low: 100, high: 100, volume: 1 }], totalVolume: 1, developing: true, actual: { lastSequence: through }, ...overrides,
    })) });
  }));
  function render() {
    hook.cursor = 0;
    hook.pending = [];
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const result = useVolumeProfileChart(core, props);
    hook.pending.forEach(work => work());
    return result;
  }
  async function respond(from: number) {
    requests.slice(from).forEach(({ respond }) => respond());
    await vi.advanceTimersByTimeAsync(0);
    render();
  }
  render();
  render();
  return { core, props, requests, render, respond, setProfiles };
}

describe("volume profile request scheduling", () => {
  it("keeps all three developing sessions refreshed when the reveal boundary continuously advances", async () => {
    const s = setup("fair");
    await vi.advanceTimersByTimeAsync(120);
    expect(s.requests.map(({ rows }) => rows)).toEqual([48, 24]);
    await s.respond(0);
    await vi.advanceTimersByTimeAsync(380);
    expect(s.requests[2].rows).toBe(32);
    await s.respond(2);

    s.props.currentSourceSequence = 11;
    s.render();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.requests.slice(3).map(({ rows }) => rows)).toEqual([48, 24]);
    await s.respond(3);

    s.props.currentSourceSequence = 12;
    s.render();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.requests[5]).toMatchObject({ rows: 32, through: 12 });
    await s.respond(5);
  });

  it("keeps the pane limit across an edit and ignores responses for replaced requests", async () => {
    const s = setup("limit");
    await vi.advanceTimersByTimeAsync(120);
    expect(s.requests).toHaveLength(2);
    s.props.volumeProfile!.us.style.rows = 64;
    s.render();
    await vi.advanceTimersByTimeAsync(500);
    expect(s.requests).toHaveLength(2);

    await s.respond(0);
    expect(s.setProfiles.mock.lastCall?.[1].map(({ style }: { style: { rows: number } }) => style.rows)).toEqual([24]);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.requests.slice(2).map(({ rows }) => rows)).toEqual([64, 32]);
    await s.respond(2);
  });

  it("shows the RTH explanation for a fixed range that the server excludes", async () => {
    const s = setup("fixed-rth");
    s.core.displaySession = "RTH";
    s.props.volumeProfile = undefined;
    const anchor = { timestamp: "2026-06-08T00:00:00Z", price: 0, sourceSequence: 0 };
    s.props.drawings = [{ id: "profile", datasetId: "fixed-rth", type: "FIXED_VOLUME_PROFILE",
      geometry: { start: anchor, end: anchor }, style: DEFAULT_VOLUME_PROFILE_STYLE, createdAt: "", updatedAt: "" }];
    s.render();
    await vi.advanceTimersByTimeAsync(120);
    expect(s.render().outsideRth).toBe(false);
    s.requests[0].respond({ rows: [], totalVolume: 0, actual: null, outsideDisplaySession: true, developing: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.render().outsideRth).toBe(true);
  });
});
