import { beforeEach, expect, it, vi } from "vitest";
import { effectScope, nextTick } from "vue";

import { GRID_TYPES } from "@/lib/data/gridTypeDetector.ts";
import type { TModelInfo } from "@/lib/types/GlobeTypes.ts";

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onBeforeMount: vi.fn(),
  onBeforeUnmount: vi.fn(),
  onUnmounted: vi.fn(),
  useSSRContext: () => ({}),
}));
vi.stubGlobal("localStorage", { getItem: () => null });

const { createPinia, setActivePinia } = await import("pinia");
const { useGlobeControlStore } = await import("@/store/store.ts");
const { useUrlParameterStore } = await import("@/store/paramStore.ts");
const { default: Controls } = await import("@/ui/overlays/Controls.vue");
const { createVectorMagnitudeVarInfo } =
  await import("@/ui/grids/composables/vectorMagnitudeScalar.ts");

beforeEach(() => setActivePinia(createPinia()));

function setupControls(varname = "rlds", levels?: TModelInfo["levels"]) {
  const store = useGlobeControlStore();
  store.varnameSelector = varname;
  store.varnameDisplay = varname;
  store.varinfo = {
    attrs: { units: "W m-2" },
    bounds: { low: 100, high: 500 },
    dimInfo: [],
    dimRanges: [],
  };
  const params = useUrlParameterStore();
  params.paramBoundLow = "0";
  params.paramBoundHigh = "600";
  const expose = vi.fn();
  const scope = effectScope();
  scope.run(() =>
    Controls.setup!(
      {
        modelInfo: {
          vars: { [varname]: { ["default_range"]: { low: 0, high: 600 } } },
          levels,
        } as unknown as TModelInfo,
        gridType: GRID_TYPES.TRIANGULAR,
        currentSource: "triangular",
        infoPanelOpen: false,
        onOnSnapshot: undefined,
        onOnRotate: undefined,
        onToggleDisplay: undefined,
        onToggleInfoPanel: undefined,
      },
      { expose, attrs: {}, slots: {}, emit: vi.fn() }
    )
  );
  expose.mock.calls[0][0].initForDataset();
  return { store, scope };
}

it("preserves omitted URL settings and clamps invalid projection coordinates", () => {
  const store = useGlobeControlStore();
  const originalMode = store.projectionMode;
  store.projectionCenter = { lat: 10, lon: 20 };
  store.applyProjectionParams({ paramProjection: "unknown" });
  expect(store.projectionMode).toBe(originalMode);
  expect(store.projectionCenter).toEqual({ lat: 10, lon: 20 });

  store.applyProjectionParams({ paramLat: "invalid", paramLon: "200" });
  expect(store.projectionCenter).toEqual({ lat: 0, lon: 180 });
  store.applyProjectionParams({ paramLat: "-100" });
  expect(store.projectionCenter).toEqual({ lat: -90, lon: 0 });
});

it("uses magnitude bounds and restores the scalar's custom bounds", async () => {
  const { store, scope } = setupControls();
  try {
    await nextTick();
    expect(store.selection).toEqual({ low: 0, high: 600 });
    store.setStreamlineLayerEnabled(true);
    const magnitude = {
      longName: "Vector magnitude",
      units: "m s-1",
      data: new Float32Array([0.016, 30.074]),
      min: 0.016,
      max: 30.074,
    };
    store.setStreamlineMagnitudeInfo(magnitude, true);
    store.setStreamlineMagnitudeDisplayed(true);
    // what the scalar field cache does when it shows the magnitude
    store.varnameDisplay = "vector_magnitude";
    store.varinfo = createVectorMagnitudeVarInfo(store.varinfo, magnitude);
    await nextTick();
    expect(store.selection).toEqual({ low: 0.016, high: 30.074 });

    store.setStreamlineMagnitudeDisplayed(false);
    store.varnameDisplay = "rlds";
    store.varinfo!.bounds = { low: 100, high: 500 };
    await nextTick();
    expect(store.selection).toEqual({ low: 0, high: 600 });
  } finally {
    scope.stop();
  }
});

it("keeps the bounds when a level switch renames the variable", async () => {
  const { store, scope } = setupControls("0/rlds", [
    { path: "0" },
    { path: "1" },
  ] as TModelInfo["levels"]);
  try {
    await nextTick();
    store.signifyVariableChange();
    store.userBoundsLow = 10;
    store.userBoundsHigh = 20;
    store.varnameSelector = "1/rlds";
    await nextTick();
    expect([store.userBoundsLow, store.userBoundsHigh]).toEqual([10, 20]);
  } finally {
    scope.stop();
  }
});

it("keeps incomplete dimension edits out of the data selection", async () => {
  const { default: DimensionControl } =
    await import("@/ui/overlays/controls/DimensionControl.vue");
  const store = useGlobeControlStore();
  store.dimSlidersValues = [7];
  store.setStreamlineLevelInfo({
    dimensionName: "level",
    values: [1000, 850, 700],
  });
  store.setStreamlineMagnitudeDisplayed(true);
  store.setStreamlineLevelIndex(1);
  store.varinfo = {
    attrs: {},
    bounds: { low: 0, high: 1 },
    dimInfo: [],
    dimRanges: [{ name: "time", minBound: 0, maxBound: 8759, startPos: 0 }],
  };
  const scope = effectScope();
  vi.useFakeTimers();
  try {
    const { localSliders, localDisplayedMagnitudeLevel } = scope.run(() =>
      DimensionControl.setup!(
        {},
        { expose: vi.fn(), attrs: {}, slots: {}, emit: vi.fn() }
      )
    ) as unknown as {
      localSliders: { value: (number | "")[] };
      localDisplayedMagnitudeLevel: { value: number | "" };
    };
    localSliders.value[0] = 12;
    localDisplayedMagnitudeLevel.value = 2;
    await nextTick();
    for (const invalid of ["", -1, 2.5, 8760] as const) {
      localSliders.value[0] = invalid;
      localDisplayedMagnitudeLevel.value = invalid;
      await vi.advanceTimersByTimeAsync(600);
      expect(store.dimSlidersValues).toEqual([7]);
      expect(store.streamlineLevelIndex).toBe(1);
    }

    localSliders.value[0] = 0;
    localDisplayedMagnitudeLevel.value = 0;
    await vi.advanceTimersByTimeAsync(600);
    expect(store.dimSlidersValues).toEqual([0]);
    expect(store.streamlineLevelIndex).toBe(0);
  } finally {
    scope.stop();
    vi.useRealTimers();
  }
});
