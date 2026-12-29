import { Object3D, Scene } from "three";
import { expect, it, onTestFinished, vi } from "vitest";
import { computed, effectScope, watch } from "vue";

import { STREAMLINES_NEED_WHOLE_LEVEL } from "@/lib/data/levels.ts";
import { IrregularVectorField } from "@/lib/data/vectorField.ts";
import {
  ProjectionHelper,
  PROJECTION_TYPES,
} from "@/lib/projection/projectionUtils.ts";
import { ZARR_FORMAT, type TSources } from "@/lib/types/GlobeTypes.ts";

const { load, createLayer, logError } = vi.hoisted(() => ({
  load: vi.fn(),
  createLayer: vi.fn(),
  logError: vi.fn(),
}));
vi.mock("@/lib/data/streamlineData.ts", () => ({ loadVectorComponents: load }));
vi.mock("@/lib/layers/streamlineParticles.ts", () => ({
  StreamlineParticleLayer: { create: createLayer },
}));
vi.mock("@/ui/common/useLog.ts", () => ({ useLog: () => ({ logError }) }));
vi.stubGlobal("localStorage", { getItem: () => null });

const { createPinia, setActivePinia } = await import("pinia");
const { useGlobeControlStore } = await import("@/store/store.ts");
const { useGridStreamlines } =
  await import("@/ui/grids/composables/useGridStreamlines.ts");

const context = {
  dimensionNames: ["time", "cell"],
  spatialDimensionNames: ["cell"],
  indices: [0, null],
  latitudes: new Float32Array([10]),
  longitudes: new Float32Array([20]),
};
const components = {
  uData: new Float32Array([3]),
  vData: new Float32Array([4]),
  levelInfo: { dimensionName: "height", values: [10, 20] },
  magnitudeInfo: { longName: "Speed", units: "m/s" },
  canDeriveMagnitude: true,
};

function particleLayer() {
  return {
    object: new Object3D(),
    dispose: vi.fn(),
    updateProjection: vi.fn(),
    setRenderOrder: vi.fn(),
    setOpacity: vi.fn(),
  };
}

// eslint-disable-next-line max-lines-per-function
function setup(isPartialLevel?: () => boolean) {
  setActivePinia(createPinia());
  const store = useGlobeControlStore();
  store.setStreamlineLayerEnabled(true);
  const scope = effectScope();
  onTestFinished(() => {
    scope.stop();
    vi.restoreAllMocks();
  });
  const scene = new Scene();
  const source = { store: "wind.zarr", dataset: "" };
  const sources: TSources = {
    ["zarr_format"]: ZARR_FORMAT.V3,
    levels: [
      { grid: source, time: source, datasources: { u: source, v: source } },
    ],
  };
  load.mockReset().mockResolvedValue(components);
  createLayer.mockReset().mockImplementation(async () => particleLayer());
  logError.mockClear();
  const createField = vi
    .spyOn(IrregularVectorField, "create")
    .mockResolvedValue({} as IrregularVectorField);
  const showMagnitude = vi.fn();
  const restoreScalar = vi.fn().mockResolvedValue(true);
  const grid = scope.run(() =>
    useGridStreamlines({
      getDatasources: () => sources,
      getPreferredVariable: () => "u",
      getDataVar: vi.fn(),
      getScene: () => scene,
      redraw: vi.fn(),
      projectionHelper: computed(
        () =>
          new ProjectionHelper(PROJECTION_TYPES.MERCATOR, { lat: 0, lon: 0 })
      ),
      onProjectionChange: vi.fn(),
      registerAnimationCallback: vi.fn(),
      showMagnitude,
      restoreScalar,
      isPartialLevel,
    })
  )!;
  return {
    grid,
    store,
    scene,
    scope,
    createField,
    showMagnitude,
    restoreScalar,
  };
}

it("publishes the level after field preparation and the magnitude just before installation", async () => {
  const { grid, store, scene, createField, showMagnitude } = setup();
  store.setStreamlineMagnitudeDisplayed(true);
  createField.mockImplementationOnce(async () => {
    expect(store.streamlineLevelInfo).toBeUndefined();
    return {} as IrregularVectorField;
  });
  createLayer.mockImplementationOnce(async () => {
    expect(store.streamlineLevelInfo).toEqual(components.levelInfo);
    expect(store.streamlineMagnitudeInfo).toBeUndefined();
    return particleLayer();
  });
  showMagnitude.mockImplementation(() => {
    expect(store.streamlineMagnitudeInfo).toEqual(components.magnitudeInfo);
    expect(scene.children).toHaveLength(0);
  });
  await grid.setContext(context);
  expect(scene.children).toHaveLength(1);
  expect(showMagnitude).toHaveBeenCalledWith(
    expect.objectContaining({ min: 5, max: 5 })
  );
});

it("reuses paths and magnitude for the same selection but reloads on a vertical level change", async () => {
  const { grid, store, showMagnitude, restoreScalar } = setup();
  await grid.setContext(context);
  expect(restoreScalar).toHaveBeenCalledOnce();
  store.setStreamlineMagnitudeDisplayed(true);
  await grid.refresh(true);
  expect(showMagnitude).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
  expect(createLayer).toHaveBeenCalledOnce();
  store.setStreamlineLevelIndex(1);
  await grid.refresh(true);
  expect(load).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenLastCalledWith(
    expect.objectContaining({ selectedLevelIndex: 1 })
  );
});

it("clears incompatible components without building a field", async () => {
  const { grid, store, createField } = setup();
  load.mockResolvedValueOnce({ incompatibility: "different grids" });
  await grid.setContext(context);
  expect(store.streamlineIncompatibility).toBe("different grids");
  expect(createField).not.toHaveBeenCalled();
  expect(store.streamlineLoading).toBe(false);
});

it.each(["suspend", "dispose"])(
  "ignores a pending load after %s",
  async (action) => {
    const { grid, scope, store, createField } = setup();
    let finish!: (value: typeof components) => void;
    load.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const pending = grid.setContext(context);
    if (action === "suspend") {
      grid.suspend();
    } else {
      scope.stop();
    }
    finish(components);
    await pending;
    expect(createField).not.toHaveBeenCalled();
    expect(store.streamlineLoading).toBe(false);
    expect(store.streamlineLevelInfo).toBeUndefined();
  }
);

it("rebuilds after a new context even when the selection is the same", async () => {
  const { grid, store, scene } = setup();
  await grid.setContext(context);
  const first = scene.children[0];
  store.setStreamlineLayerEnabled(false);
  // e.g. another resolution level with the same variable names and indices
  await grid.setContext({ ...context, latitudes: new Float32Array([50]) });
  expect(scene.children).toHaveLength(0);
  store.setStreamlineLayerEnabled(true);
  await grid.refresh(true);
  expect(load).toHaveBeenCalledTimes(2);
  expect(scene.children).toHaveLength(1);
  expect(scene.children[0]).not.toBe(first);
});

it("shows cached streamlines again when re-enabled on the same context", async () => {
  const { grid, store, scene } = setup();
  await grid.setContext(context);
  const first = scene.children[0];
  store.setStreamlineLayerEnabled(false);
  await grid.refresh(true);
  store.setStreamlineLayerEnabled(true);
  await grid.refresh(true);
  expect(load).toHaveBeenCalledOnce();
  expect(scene.children).toEqual([first]);
});

it("keeps the streamlines on screen when the next build is cancelled", async () => {
  const { grid, store, scene, createField } = setup();
  await grid.setContext(context);
  const shown = scene.children[0];
  createField.mockImplementationOnce(async (_lat, _lon, _u, _v, options) => {
    expect(options!.isCancelled!()).toBe(false);
    store.setStreamlineLayerEnabled(false);
    expect(options!.isCancelled!()).toBe(true);
    return undefined;
  });
  await grid.setContext({ ...context, indices: [1, null] });
  expect(scene.children).toEqual([shown]);
  expect(store.streamlinePair).toMatchObject({ u: "u", v: "v" });
});

it("drops a superseded build without touching the newer one", async () => {
  const { grid, scene, createField } = setup();
  let finish!: (field: undefined) => void;
  createField.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const stale = grid.setContext(context);
  await vi.waitFor(() => expect(createField).toHaveBeenCalledOnce());
  await grid.setContext({ ...context, indices: [1, null] });
  const shown = scene.children[0];
  finish(undefined);
  await stale;
  expect(shown).toBeDefined();
  expect(scene.children).toEqual([shown]);
});

it("clears and reports a field that cannot be built", async () => {
  const { grid, store, scene, createField } = setup();
  await grid.setContext(context);
  store.setStreamlineMagnitudeDisplayed(true);
  const error = new Error("no finite samples");
  createField.mockRejectedValueOnce(error);
  await grid.setContext(context);
  expect(scene.children).toHaveLength(0);
  expect(store.streamlinePair).toBeUndefined();
  expect(store.streamlineMagnitudeDisplayed).toBe(false);
  expect(store.streamlineLoading).toBe(false);
  expect(logError).toHaveBeenCalledWith(error, expect.any(String));
});

it("builds the field a grid supplies from the loaded components", async () => {
  const { grid, createField } = setup();
  const field = {} as IrregularVectorField;
  const createOwnField = vi.fn(() => field);
  const { dimensionNames, spatialDimensionNames, indices } = context;
  await grid.setContext({
    dimensionNames,
    spatialDimensionNames,
    indices,
    expectedDataLength: 12,
    createField: createOwnField,
  });
  expect(load).toHaveBeenCalledWith(
    expect.objectContaining({ expectedDataLength: 12 })
  );
  expect(createOwnField).toHaveBeenCalledWith(
    components.uData,
    components.vData,
    expect.anything()
  );
  expect(createField).not.toHaveBeenCalled();
  expect(createLayer.mock.calls[0][0]).toBe(field);
});

it("asks for a whole level only once streamlines are enabled", async () => {
  const { grid, store } = setup(() => true);
  store.setStreamlineLayerEnabled(false);
  await grid.setContext(context);
  expect(store.streamlinePair).toMatchObject({ u: "u", v: "v" });
  expect(store.streamlineIncompatibility).toBeUndefined();
  store.setStreamlineLayerEnabled(true);
  await grid.refresh(true);
  expect(store.streamlineIncompatibility).toBe(STREAMLINES_NEED_WHOLE_LEVEL);
  expect(load).not.toHaveBeenCalled();
});

it("clears for a slice without streamlines and leaves the pair before the first one", async () => {
  const { grid, store, scene } = setup();
  const pair = { u: "u", v: "v", kind: "u/v" } as const;
  store.setStreamlinePair(pair);
  await grid.refresh();
  expect(store.streamlinePair).toEqual(pair);
  await grid.setContext(context);
  await grid.setContext(undefined);
  expect(scene.children).toHaveLength(0);
  expect(store.streamlinePair).toBeUndefined();
});

it("finishes a build while the level is synced to the scalar slider, then loads that level", async () => {
  const { grid, store, scene, scope } = setup();
  // what the layer panel does when the level axis becomes known
  scope.run(() =>
    watch(
      () => store.streamlineLevelInfo,
      () => store.setStreamlineLevelIndex(1, false)
    )
  );
  await grid.setContext(context);
  expect(scene.children).toHaveLength(1);
  expect(load).toHaveBeenCalledOnce();
  expect(store.streamlineLevelIndex).toBe(1);
  await grid.refresh(true);
  expect(load).toHaveBeenLastCalledWith(
    expect.objectContaining({ selectedLevelIndex: 1 })
  );
});
