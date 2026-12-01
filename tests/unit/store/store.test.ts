import { beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
  clear: () => undefined,
});

const { createPinia, setActivePinia } = await import("pinia");
const {
  BUILTIN_LAYER_IDS,
  BUILTIN_LAYER_NAMES,
  LAYER_KINDS,
  LAYER_OPACITY,
  useGlobeControlStore,
} = await import("@/store/store.ts");

beforeEach(() => {
  setActivePinia(createPinia());
});

it("starts with only coastlines and the active data grid", () => {
  const store = useGlobeControlStore();

  expect(store.layerStack.map((layer) => layer.id)).toEqual([
    BUILTIN_LAYER_IDS.COASTLINES,
    BUILTIN_LAYER_IDS.GRID,
  ]);
});

it("defaults layer opacity to opaque and clamps updates", () => {
  const store = useGlobeControlStore();
  store.restoreBuiltinLayer(LAYER_KINDS.BASEMAP);
  const basemapLayer = store.layerStack.find(
    (layer) => layer.id === BUILTIN_LAYER_IDS.BASEMAP
  );

  expect(basemapLayer?.opacity).toBe(LAYER_OPACITY.MAX);

  store.updateLayerOpacity(BUILTIN_LAYER_IDS.BASEMAP, 0.35);
  expect(basemapLayer?.opacity).toBe(0.35);

  store.updateLayerOpacity(BUILTIN_LAYER_IDS.BASEMAP, -0.25);
  expect(basemapLayer?.opacity).toBe(LAYER_OPACITY.MIN);

  store.updateLayerOpacity(BUILTIN_LAYER_IDS.BASEMAP, 1.25);
  expect(basemapLayer?.opacity).toBe(LAYER_OPACITY.MAX);

  store.addTextureLayer("texture-layer", "Texture layer");
  const textureLayer = store.layerStack.find(
    (layer) => layer.id === "texture-layer"
  );
  expect(textureLayer?.opacity).toBe(LAYER_OPACITY.MAX);

  store.updateLayerOpacity("texture-layer", 0.5);
  expect(textureLayer?.opacity).toBe(0.5);
});

it("enables streamlines without selecting the derived magnitude", () => {
  const store = useGlobeControlStore();

  expect(store.isStreamlineLayerEnabled()).toBe(false);
  expect(store.streamlineMagnitudeDisplayed).toBe(false);
  store.setStreamlineLayerEnabled(true);
  expect(store.isStreamlineLayerEnabled()).toBe(true);
  store.setStreamlineMagnitudeInfo(
    { longName: "Vector magnitude", units: "m s-1" },
    true
  );
  expect(store.streamlineMagnitudeRequested).toBe(false);
  expect(store.streamlineMagnitudeDisplayed).toBe(false);

  store.setStreamlineMagnitudeDisplayed(true);
  store.setStreamlineLayerEnabled(false);
  expect(store.isStreamlineLayerEnabled()).toBe(false);
  expect(store.streamlineMagnitudeRequested).toBe(false);
  expect(store.streamlineMagnitudeDisplayed).toBe(false);

  store.setStreamlineLayerEnabled(true);
  expect(store.streamlineMagnitudeDisplayed).toBe(false);
});

it("switches between the derived vector magnitude and selected scalar", () => {
  const store = useGlobeControlStore();
  store.setStreamlineLayerEnabled(true);
  store.varnameSelector = "temperature";

  store.setStreamlineMagnitudeDisplayed(true, true);
  expect(store.streamlineMagnitudeDisplayed).toBe(true);
  expect(store.streamlineScalarRevision).toBe(1);

  store.setStreamlineMagnitudeDisplayed(false, true);
  expect(store.streamlineMagnitudeRequested).toBe(false);
  expect(store.streamlineMagnitudeDisplayed).toBe(false);
  expect(store.streamlineScalarRevision).toBe(2);
  expect(store.varnameSelector).toBe("temperature");
  expect(store.isStreamlineLayerEnabled()).toBe(true);
});

it("restores a requested magnitude after a transient incompatible pair", () => {
  const store = useGlobeControlStore();
  store.setStreamlineLayerEnabled(true);
  store.setStreamlineMagnitudeDisplayed(true);
  store.varnameSelector = "temperature";
  store.varnameDisplay = "vector_magnitude";

  store.setStreamlineMagnitudeInfo(undefined);
  expect(store.streamlineMagnitudeRequested).toBe(true);
  expect(store.streamlineMagnitudeDisplayed).toBe(false);
  expect(store.streamlineScalarRevision).toBe(1);

  store.setStreamlineMagnitudeInfo(
    { longName: "Vector magnitude", units: "m s-1" },
    true
  );
  expect(store.streamlineMagnitudeDisplayed).toBe(true);
});

it("selects a streamline level and resets it with the vector components", () => {
  const store = useGlobeControlStore();
  store.setStreamlineLevelInfo({
    dimensionName: "level",
    values: [1000, 850, 700],
    units: "hPa",
  });

  store.setStreamlineLevelIndex(2);
  expect(store.streamlineLevelIndex).toBe(2);
  expect(store.streamlineSelectionRevision).toBe(1);

  store.setStreamlineLevelIndex(1, false);
  expect(store.streamlineLevelIndex).toBe(1);
  expect(store.streamlineSelectionRevision).toBe(1);

  store.setStreamlineSelection({ automatic: false, u: "ua", v: "va" });
  expect(store.streamlineLevelIndex).toBe(0);
  expect(store.streamlineLevelInfo).toBeUndefined();
});

it("stores active data layer visibility and opacity", () => {
  const store = useGlobeControlStore();
  const gridLayer = store.layerStack.find(
    (layer) => layer.id === BUILTIN_LAYER_IDS.GRID
  );

  expect(gridLayer?.visible).toBe(true);
  store.toggleLayerVisibility(BUILTIN_LAYER_IDS.GRID);
  store.updateLayerOpacity(BUILTIN_LAYER_IDS.GRID, 0.4);

  expect(gridLayer?.visible).toBe(false);
  expect(gridLayer?.opacity).toBe(0.4);
});

it("removes and restores built-in layers", () => {
  const store = useGlobeControlStore();

  expect(
    store.layerStack.some((layer) => layer.id === BUILTIN_LAYER_IDS.BASEMAP)
  ).toBe(false);

  store.restoreBuiltinLayer(LAYER_KINDS.BASEMAP);
  expect(store.layerStack[0]?.id).toBe(BUILTIN_LAYER_IDS.BASEMAP);
  expect(store.layerStack[0]?.name).toBe(
    BUILTIN_LAYER_NAMES[LAYER_KINDS.BASEMAP]
  );
  expect(store.layerStack[0]?.visible).toBe(true);
  expect(store.layerStack[0]?.opacity).toBe(LAYER_OPACITY.MAX);

  store.restoreBuiltinLayer(LAYER_KINDS.BASEMAP);
  expect(
    store.layerStack.filter((layer) => layer.id === BUILTIN_LAYER_IDS.BASEMAP)
  ).toHaveLength(1);
});

it("sets volume layer visibility and selection", () => {
  const store = useGlobeControlStore();

  expect(store.isVolumeLayerEnabled()).toBe(false);
  store.setVolumeSelections([
    { variable: "clw", color: "#ffffff", opacity: 0.8 },
  ]);
  store.setVolumeLayerEnabled(true);
  expect(store.isVolumeLayerEnabled()).toBe(true);
  expect(store.volumeSelections).toEqual([
    { variable: "clw", color: "#ffffff", opacity: 0.8 },
  ]);
  store.setVolumeLayerEnabled(false);
  expect(store.isVolumeLayerEnabled()).toBe(false);
});

it("turns automatic level selection off on a manual pick", () => {
  const store = useGlobeControlStore();

  expect(store.selectedLevel).toBe(0);
  expect(store.levelAuto).toBe(true);
  store.selectLevel(2, false);
  expect(store.selectedLevel).toBe(2);
  expect(store.levelAuto).toBe(true);

  store.selectLevel(1);
  expect(store.selectedLevel).toBe(1);
  expect(store.levelAuto).toBe(false);

  store.setLevelAuto(true);
  expect(store.levelAuto).toBe(true);
});

it("shares the colour range across levels unless the variable sums over cells", () => {
  const store = useGlobeControlStore();
  const varinfo = (cellMethods: string) => ({
    dimInfo: [],
    bounds: {},
    dimRanges: [],
    attrs: { cell_methods: cellMethods }, // eslint-disable-line camelcase
  });

  store.updateVarInfo(varinfo("cell: mean"), []);
  expect(store.sharesLevelRange()).toBe(true);
  store.updateVarInfo(varinfo("time: mean area: sum"), []);
  expect(store.sharesLevelRange()).toBe(false);

  // the user's choice wins, also on a variable with another default
  store.setLevelRangeShared(true);
  expect(store.levelRangeShared).toBe(true);
  store.updateVarInfo(varinfo("cell: mean"), []);
  expect(store.sharesLevelRange()).toBe(true);
  store.setLevelRangeShared(false);
  expect(store.sharesLevelRange()).toBe(false);

  // back to the default: no choice left
  store.setLevelRangeShared(true);
  expect(store.levelRangeShared).toBeUndefined();
  expect(store.sharesLevelRange({ cell_methods: "area: sum" })).toBe(false); // eslint-disable-line camelcase
});

it("locks the globe's view north up, turning it so, and steps the north action", () => {
  const store = useGlobeControlStore();
  expect(store.northLocked).toBe(false);
  store.bearing = 123.45;
  store.toggleNorthLock();
  expect(store.northLocked).toBe(true);
  // locking turns the view north up
  expect(store.northResetRequest).toBe(1);
  store.toggleNorthLock();
  expect(store.northLocked).toBe(false);
  expect(store.northResetRequest).toBe(1);

  // the `North` action: north up, locked so, free again
  store.stepNorthAction();
  expect(store.northResetRequest).toBe(2);
  expect(store.northLocked).toBe(false);
  store.bearing = 0; // as the scene reports it once the view is turned
  store.stepNorthAction();
  expect(store.northLocked).toBe(true);
  store.stepNorthAction();
  expect(store.northLocked).toBe(false);
});
