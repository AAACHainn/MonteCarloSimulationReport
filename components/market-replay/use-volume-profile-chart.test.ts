import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultVolumeProfilePreferences, type VolumeProfileResponse } from "@/lib/market-replay/volume-profile";
import { DEFAULT_VOLUME_PROFILE_STYLE } from "@/lib/market-replay/volume-profile-style";
import { useAnchoredVwapChart } from "./use-anchored-vwap-chart";
import { DEFAULT_AVWAP_STYLE } from "@/lib/market-replay/chart-drawings";
import { useVolumeProfileChart } from "./use-volume-profile-chart";

const hook = vi.hoisted(() => ({
  cursor: 0,
  slots: new Map<number, unknown>(),
  effects: new Map<number, { deps: unknown[]; cleanup?: () => void }>(),
  pending: [] as Array<() => void>,
}));
vi.mock("@/components/appearance-provider", () => ({ useAppearance: () => ({ mode: "light" }) }));
vi.mock("react", () => {
  function effect(work: () => (() => void) | undefined, deps?: unknown[]) {
    const id = hook.cursor++;
    const previous = hook.effects.get(id);
    if (previous && deps && deps.every((value, index) => Object.is(value, previous.deps[index]))) return;
    hook.pending.push(() => { previous?.cleanup?.(); hook.effects.set(id, { deps: deps ?? [], cleanup: work() }); });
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

describe("anchored VWAP request scheduling", () => {
  it("gives waiting panes the next available slots even while earlier panes have new samples", async () => {
    const requests: { anchor: number; samples: number[]; respond: () => void }[] = [];
    vi.stubGlobal("fetch", (_path: string, init: RequestInit) => new Promise<Response>(resolve => {
      const { anchorSequence, samples } = JSON.parse(String(init.body)) as { anchorSequence: number; samples: number[] };
      requests.push({ anchor: anchorSequence, samples, respond: () => resolve(Response.json({ sourceSeconds: 1,
        through: samples.at(-1), pending: false, points: samples.map(sequence => ({ sequence, value: 100, missing: 0 })) })) });
    }));
    const panes = [0, 1, 2, 3].map(anchor => {
      const slots = new Map<number, unknown>();
      const effects = new Map<number, { deps: unknown[]; cleanup?: () => void }>();
      const timestamp = "2026-06-08T00:00:00Z";
      const scale = { getVisibleLogicalRange: () => ({ from: 0, to: 0 }),
        subscribeVisibleLogicalRangeChange: vi.fn(), unsubscribeVisibleLogicalRangeChange: vi.fn() };
      const core = { replaySession: { id: "session", activeProjectionId: "projection" }, displaySession: "ETH",
        visibleBars: [{ timestamp, firstSequence: 0, lastSequence: 10 }],
        chartRef: { current: { timeScale: () => scale } }, anchoredVwapPrimitiveRef: { current: { setCurves: vi.fn() } },
      } as unknown as Parameters<typeof useAnchoredVwapChart>[0];
      const props = { datasetId: "avwap-fair-queue", currentSourceSequence: 10, displayIntervalSeconds: 60,
        drawings: [{ type: "ANCHORED_VWAP", id: `drawing-${anchor}`, style: DEFAULT_AVWAP_STYLE,
          geometry: { anchor: { sourceSequence: anchor, timestamp, price: 99 } } }] } as Parameters<typeof useAnchoredVwapChart>[1];
      function render() {
        hook.cursor = 0;
        hook.pending = [];
        hook.slots = slots;
        hook.effects = effects;
        // eslint-disable-next-line react-hooks/rules-of-hooks
        useAnchoredVwapChart(core, props);
        hook.pending.forEach(work => work());
      }
      return { render, advance: () => {
        props.currentSourceSequence = 11;
        core.visibleBars = core.visibleBars.map(bar => ({ ...bar, lastSequence: 11 }));
        render();
      }, unmount: () => { effects.forEach(({ cleanup }) => cleanup?.()); effects.clear(); } };
    });
    try {
      for (const pane of panes) { pane.render(); pane.render(); }
      await vi.advanceTimersByTimeAsync(500);
      expect(requests.map(({ anchor }) => anchor)).toEqual([0, 1]);
      for (const pane of panes) pane.advance();
      requests.slice(0, 2).forEach(({ respond }) => respond());
      await vi.advanceTimersByTimeAsync(0);
      expect(requests.slice(2).map(({ anchor, samples }) => [anchor, samples])).toEqual([[2, [11]], [3, [11]]]);
    } finally {
      for (const pane of panes) pane.unmount();
      requests.forEach(({ respond }) => respond());
      await vi.advanceTimersByTimeAsync(0);
    }
  });

  it("discards a response started before a rewind even if the previous cursor is reached again", async () => {
    const setCurves = vi.fn();
    const scale = { getVisibleLogicalRange: () => ({ from: 0, to: 0 }),
      subscribeVisibleLogicalRangeChange: vi.fn(), unsubscribeVisibleLogicalRangeChange: vi.fn() };
    const core = {
      replaySession: { id: "session", activeProjectionId: "projection" }, displaySession: "ETH",
      visibleBars: [{ timestamp: "2026-06-08T00:00:00Z", firstSequence: 0, lastSequence: 10 }],
      chartRef: { current: { timeScale: () => scale } }, anchoredVwapPrimitiveRef: { current: { setCurves } },
    } as unknown as Parameters<typeof useAnchoredVwapChart>[0];
    const props = { datasetId: "avwap-test", currentSourceSequence: 10, displayIntervalSeconds: 60,
      drawings: [{ type: "ANCHORED_VWAP", id: "drawing", style: DEFAULT_AVWAP_STYLE, geometry: {
        anchor: { sourceSequence: 0, timestamp: "2026-06-08T00:00:00Z", price: 99 },
      } }] } as Parameters<typeof useAnchoredVwapChart>[1];
    const responses: ((value: Response) => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise<Response>(resolve => responses.push(resolve)));
    function render() {
      hook.cursor = 0;
      hook.pending = [];
      // eslint-disable-next-line react-hooks/rules-of-hooks
      useAnchoredVwapChart(core, props);
      hook.pending.forEach(work => work());
    }
    function respond(index: number, value: number) {
      responses[index](Response.json({ sourceSeconds: 1, through: 10, pending: false, points: [{ sequence: 10, value, missing: 0 }] }));
    }
    render(); render();
    await vi.advanceTimersByTimeAsync(500);
    expect(responses).toHaveLength(1);
    props.currentSourceSequence = 5; render();
    props.currentSourceSequence = 10; render();
    respond(0, 100);
    await vi.advanceTimersByTimeAsync(0); render();
    expect(setCurves.mock.lastCall?.[0][0].points[0].value).toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    respond(1, 101);
    await vi.advanceTimersByTimeAsync(0); render();
    expect(setCurves.mock.lastCall?.[0][0].points[0].value).toBe(101);
  });
});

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

  it("fades the RTH explanation after three seconds without resetting on unrelated redraws", async () => {
    const s = setup("fixed-rth");
    s.core.displaySession = "RTH";
    s.props.volumeProfile = undefined;
    const anchor = { timestamp: "2026-06-08T00:00:00Z", price: 0, sourceSequence: 0 };
    s.props.drawings = [
      { id: "profile", datasetId: "fixed-rth", type: "FIXED_VOLUME_PROFILE",
        geometry: { start: anchor, end: anchor }, style: DEFAULT_VOLUME_PROFILE_STYLE, createdAt: "", updatedAt: "" },
      { id: "vwap", datasetId: "fixed-rth", type: "ANCHORED_VWAP",
        geometry: { anchor }, style: DEFAULT_AVWAP_STYLE, createdAt: "", updatedAt: "" },
    ];
    s.render();
    await vi.advanceTimersByTimeAsync(120);
    expect(s.render().outsideRthNotice).toBeNull();
    s.requests[0].respond({ rows: [], totalVolume: 0, actual: null, outsideDisplaySession: true, developing: false });
    await vi.advanceTimersByTimeAsync(0);
    s.render();
    expect(s.render().outsideRthNotice).toBe("visible");
    await vi.advanceTimersByTimeAsync(1_000);
    s.props.drawings = s.props.drawings.filter(drawing => drawing.type !== "ANCHORED_VWAP");
    expect(s.render().outsideRthNotice).toBe("visible");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(s.render().outsideRthNotice).toBe("visible");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.render().outsideRthNotice).toBe("fading");
    await vi.advanceTimersByTimeAsync(200);
    expect(s.render().outsideRthNotice).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.render().outsideRthNotice).toBeNull();
  });

  it("removes a notice when its range is deleted and cancels that notice's timers", async () => {
    const s = setup("fixed-rth-deleted");
    s.core.displaySession = "RTH";
    s.props.volumeProfile = undefined;
    const anchor = { timestamp: "2026-06-08T00:00:00Z", price: 0, sourceSequence: 0 };
    const drawings = [{ id: "profile", datasetId: "fixed-rth-deleted", type: "FIXED_VOLUME_PROFILE" as const,
      geometry: { start: anchor, end: anchor }, style: DEFAULT_VOLUME_PROFILE_STYLE, createdAt: "", updatedAt: "" }];
    s.props.drawings = drawings;
    s.render();
    await vi.advanceTimersByTimeAsync(120);
    s.requests[0].respond({ rows: [], totalVolume: 0, actual: null, outsideDisplaySession: true, developing: false });
    await vi.advanceTimersByTimeAsync(0);
    s.render();
    expect(s.render().outsideRthNotice).toBe("visible");
    await vi.advanceTimersByTimeAsync(1_000);
    s.props.drawings = [];
    expect(s.render().outsideRthNotice).toBeNull();

    s.props.drawings = drawings;
    s.render();
    expect(s.render().outsideRthNotice).toBe("visible");
    await vi.advanceTimersByTimeAsync(2_200);
    expect(s.render().outsideRthNotice).toBe("visible");
    s.core.displaySession = "ETH";
    expect(s.render().outsideRthNotice).toBeNull();
  });
});
