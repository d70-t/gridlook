import "@/utils/disposablePolyfill.ts";
import { Grid, type GridOptions } from "healpix-geo";
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import { effectScope, reactive, watch } from "vue";

import type { StreamlineParticleLayer as TParticleLayer } from "@/lib/layers/streamlineParticles.ts";
import { ZARR_FORMAT, type TSources } from "@/lib/types/GlobeTypes.ts";

type TSource = { dataset: string };
type TLevelSources = {
  levels: { datasources: Record<string, TSource> }[];
  selectedLevel?: number;
};
type TStoredLevel = { level: number; cells?: number[] };
type THoverLookup = (
  lat: number,
  lon: number
) => { value: number | null } | null;

const { beforeMount, scene, hover, fetches, stored } = vi.hoisted(() => ({
  beforeMount: [] as (() => Promise<void>)[],
  scene: { current: undefined as THREE.Scene | undefined },
  hover: { lookup: null as THoverLookup | null },
  fetches: [] as {
    dataset: string;
    variable: string;
    start: number;
    stop: number;
  }[],
  // dataset name -> its order, and the cell ids it stores when it is sparse
  stored: {} as Record<string, TStoredLevel>,
}));

const COORDINATE_CHUNK = 65536;
const source = (sources: TLevelSources) =>
  sources.levels[sources.selectedLevel ?? 0].datasources.t;
const cellCount = ({ level, cells }: TStoredLevel) =>
  cells ? cells.length : 12 * 4 ** level;

function describeArray({ dataset }: TSource, variable: string) {
  const level = stored[dataset];
  if (variable === "cell") {
    if (!level.cells) {
      throw new Error("no cell coordinate");
    }
    return { shape: [cellCount(level)], chunks: [COORDINATE_CHUNK], attrs: {} };
  }
  if (variable === "crs") {
    return {
      // eslint-disable-next-line camelcase
      attrs: { healpix_nside: 2 ** level.level, healpix_order: "nest" },
    };
  }
  return { shape: [3, cellCount(level)], chunks: [1, 65536], attrs: {} };
}

vi.stubGlobal("localStorage", { getItem: () => null });
vi.mock("vue", async (original) => ({
  ...(await original<typeof import("vue")>()),
  onBeforeMount: (callback: () => Promise<void>) => beforeMount.push(callback),
  onBeforeUnmount: vi.fn(),
  useSSRContext: () => ({}),
}));
vi.mock("@/ui/common/useLog.ts", () => ({
  useLog: () => ({ logError: vi.fn() }),
}));
vi.mock("@/ui/grids/composables/gridHoverUtils.ts", () => ({
  useGridHoverLookup: () => ({
    clearHoverLookup: () => {
      hover.lookup = null;
    },
    setHoverLookup: (lookup: THoverLookup) => {
      hover.lookup = lookup;
    },
  }),
}));
vi.mock("@/ui/grids/composables/useGridCameraState.ts", () => ({
  useGridCameraState: vi.fn(),
}));
vi.mock("@/ui/grids/composables/useGridScene.ts", async () => {
  const { ref } = await import("vue");
  return {
    useGridScene: () => ({
      getScene: () => scene.current,
      getRenderer: () => undefined,
      redraw: vi.fn(),
      fitCameraToDataset: vi.fn(),
      hoveredGeoPoint: ref(null),
    }),
  };
});
vi.mock("@/ui/grids/composables/useGridOverlays.ts", () => ({
  useGridOverlays: () => ({
    updateTextureLayers: vi.fn(),
    updateBasemap: vi.fn(),
    updateGeoJsonLayers: vi.fn(),
  }),
}));
vi.mock("@/lib/data/ZarrDataManager.ts", () => ({
  ZarrDataManager: {
    getDimensionNames: async () => ["time", "cell"],
    resolveVariablePath: (_variable: string, name: string) => name,
    getVariableInfo: async (from: TSource, variable: string) =>
      describeArray(from, variable),
    getVariableInfoByDatasetSources: async (
      sources: TLevelSources,
      variable: string
    ) => describeArray(source(sources), variable),
    getCRSInfo: async (sources: TLevelSources) =>
      describeArray(source(sources), "crs"),
    getDggsMetadata: async () => null,
    getDatasetSource: source,
  },
}));
vi.mock("@/lib/data/variableData.ts", () => ({
  getVariableDatasource: source,
  fetchDataVariable: async (_variable: string, sources: TLevelSources) =>
    describeArray(source(sources), "t"),
}));
vi.mock("@/lib/data/dimensionData.ts", () => ({
  fetchDimensionDetails: async () => [],
}));
// A cell's value is its id plus one; the coarse level is negative.
vi.mock("@/lib/grids/gridDataWorkerClient.ts", () => ({
  getGridVariableData: async (request: {
    source: TSource;
    variable: string;
    selection: ({ start: number; stop: number } | null)[];
  }) => {
    const { dataset } = request.source;
    const level = stored[dataset];
    const slice = request.selection.at(-1);
    const start = slice?.start ?? 0;
    const stop = Math.min(slice?.stop ?? cellCount(level), cellCount(level));
    fetches.push({ dataset, variable: request.variable, start, stop });
    await new Promise((resolve) => setTimeout(resolve, 1));
    const id = (index: number) => level.cells?.[index] ?? index;
    return request.variable === "cell"
      ? Float64Array.from({ length: stop - start }, (_, i) => id(start + i))
      : Float32Array.from(
          { length: stop - start },
          (_, i) => (dataset === "coarse" ? -1 : 1) * (id(start + i) + 1)
        );
  },
  terminateGridDataWorker: vi.fn(),
}));
// The worker's build, run in place.
vi.mock("@/lib/grids/healpixWorkerClient.ts", async () => {
  const healpix = await import("healpix-geo");
  const { buildHealpixGeometry, buildHealpixTexture } =
    await import("@/lib/grids/healpixCalculations.ts");
  const { ProjectionHelper } =
    await import("@/lib/projection/projectionUtils.ts");
  return {
    terminateHealpixWorker: vi.fn(),
    buildHealpixFace: async (request: {
      grid: GridOptions;
      faceIndex: number;
      data: Float32Array;
      cells?: number[];
      projectionType: ConstructorParameters<typeof ProjectionHelper>[0];
      projectionCenter: ConstructorParameters<typeof ProjectionHelper>[1];
    }) => {
      const grid = new healpix.Grid(request.grid);
      if (request.data.length !== (request.cells?.length ?? grid.nside ** 2)) {
        throw new Error("HEALPix data length does not match the grid.");
      }
      const texture = buildHealpixTexture(
        request.data,
        request.faceIndex,
        grid.nside,
        request.cells
      );
      return {
        batchIndex: request.faceIndex,
        ...buildHealpixGeometry(
          grid.replace({ level: 0, scheme: "nested" }),
          BigInt(request.faceIndex),
          9,
          new ProjectionHelper(
            request.projectionType,
            request.projectionCenter
          ),
          texture.dataRect
        ),
        ...texture,
      };
    },
  };
});

const { createPinia, setActivePinia } = await import("pinia");
const { DEFAULT_MAX_VIEW_CELLS } = await import("@/lib/data/levels.ts");
const { RGB_SOURCES } = await import("@/lib/data/rgbComposite.ts");
const { StreamlineParticleLayer } =
  await import("@/lib/layers/streamlineParticles.ts");
const { useGlobeControlStore } = await import("@/store/store.ts");
const { default: Healpix } = await import("@/ui/grids/Healpix.vue");

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// the variable shown, and three more for an RGB composite
const variablesFrom = (from: object, rgb: boolean) =>
  Object.fromEntries(
    (rgb ? ["t", "r", "g", "b"] : ["t"]).map((key) => [key, from])
  );

async function mount(
  lat: number,
  lon: number,
  // level groups that do not hold the variable: it has no levels
  levelPaths = false,
  rgb = false
) {
  beforeMount.length = 0;
  fetches.length = 0;
  hover.lookup = null;
  setActivePinia(createPinia());
  const store = useGlobeControlStore();
  store.varnameSelector = "t";
  store.setRgbLayerEnabled(rgb);
  store.updateRgbSettings({ source: RGB_SOURCES.VARIABLES });
  store.viewFootprint = {
    latMin: lat - 1,
    latMax: lat + 1,
    lonStart: lon - 1,
    lonSpan: 2,
    centreLat: lat,
    centreLon: lon,
  };
  scene.current = new THREE.Scene();
  const from = (dataset: string) => ({ store: "s.zarr", dataset });
  const sources = reactive({
    zarr_format: ZARR_FORMAT.V3, // eslint-disable-line camelcase
    selectedLevel: 0,
    levels: ["fine", "coarse"].map((name) => ({
      grid: from(name),
      time: from(name),
      datasources: variablesFrom(from(name), rgb),
      resolution: 6_500_000 / 2 ** stored[name].level,
      ...(levelPaths ? { path: name } : {}),
    })),
  }) as unknown as TSources;
  const scope = effectScope();
  scope.run(() => {
    watch(
      () => store.varinfo?.bounds,
      (bounds) => bounds && store.updateBounds(bounds)
    );
    Healpix.setup!(
      { datasources: sources },
      { expose: vi.fn(), attrs: {}, slots: {}, emit: vi.fn() }
    );
  });
  await beforeMount[0]();
  return { store, sources, scope };
}

function cellAt(level: number, lat: number, lon: number) {
  using grid = new Grid({ scheme: "nested", level });
  return Number(grid.lonLatToHealpix(Float64Array.of(lon, lat))[0]);
}

function fetchedCells(variable: string) {
  let cells = 0;
  for (const fetch of fetches) {
    if (fetch.dataset === "fine" && fetch.variable === variable) {
      cells += fetch.stop - fetch.start;
    }
  }
  return cells;
}

function expectBackdropUnderLevel(
  meshes: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]
) {
  const backdrop = meshes.filter((mesh) => mesh.renderOrder > 0);
  const level = meshes.filter((mesh) => mesh.renderOrder === 0);
  expect(backdrop.length).toBeGreaterThan(0);
  expect(level.length).toBeGreaterThan(0);
  for (const { material } of backdrop) {
    expect(material.stencilFunc).toBe(THREE.NotEqualStencilFunc);
    expect(material.stencilRef).toBe(level[0].material.stencilRef);
  }
  for (const { material } of level) {
    expect(material.stencilZPass).toBe(THREE.ReplaceStencilOp);
    expect(material.depthFunc).toBe(THREE.LessEqualDepth);
  }
}

it("loads the blocks in view of a dense level over the coarsest level", async () => {
  stored.fine = { level: 9 };
  stored.coarse = { level: 3 };
  const { store, sources, scope } = await mount(11, 31);

  // a few blocks of the 3.1M cells, and the coarse level whole
  expect(fetchedCells("t")).toBeGreaterThan(0);
  expect(fetchedCells("t")).toBeLessThanOrEqual(DEFAULT_MAX_VIEW_CELLS / 4);
  expect(store.viewLoading).toBe(true);
  // the coarse level is drawn after the level, where it left no stencil mark
  expectBackdropUnderLevel(
    scene.current!.children as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.Material
    >[]
  );
  expect(store.varinfo!.bounds.high).toBeLessThan(0);

  // hover reads the fine cell in view, and no cell where nothing is loaded
  expect(hover.lookup!(11, 31)!.value).toBe(cellAt(9, 11, 31) + 1);
  expect(hover.lookup!(-40, 170)?.value ?? null).toBeNull();

  // a view elsewhere loads its own blocks in place
  store.viewFootprint = {
    latMin: -42,
    latMax: -40,
    lonStart: 170,
    lonSpan: 2,
    centreLat: -41,
    centreLon: 171,
  };
  await wait(150);
  expect(hover.lookup!(-41, 171)!.value).toBe(cellAt(9, -41, 171) + 1);

  // the coarsest level is loaded whole, with nothing beneath it
  sources.selectedLevel = 1;
  await wait(150);
  expect(
    (scene.current!.children as THREE.Mesh[]).every(
      (mesh) => mesh.renderOrder === 0
    )
  ).toBe(true);
  expect(hover.lookup!(-41, 171)!.value).toBe(-(cellAt(3, -41, 171) + 1));
  scope.stop();
});

it("draws the RGB composite on the blocks in view", async () => {
  stored.fine = { level: 9 };
  stored.coarse = { level: 3 };
  const { store, scope } = await mount(11, 31, false, true);
  await wait(50);

  // each channel reads the blocks the level read, not its faces whole
  expect(fetchedCells("t")).toBeGreaterThan(0);
  for (const channel of ["r", "g", "b"]) {
    expect(fetchedCells(channel)).toBe(fetchedCells("t"));
  }
  const meshes = scene.current!.children as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.ShaderMaterial
  >[];
  const composite = meshes.filter((mesh) => "rgbLow" in mesh.material.uniforms);
  expect(composite.length).toBeGreaterThan(0);
  // the composite covers the rectangle of its face that the level covers
  const level = meshes.find(
    (mesh) => mesh.renderOrder === 0 && mesh.geometry === composite[0].geometry
  )!;
  for (const uniform of ["dataUvOffset", "dataUvScale"]) {
    expect(composite[0].material.uniforms[uniform].value).toEqual(
      level.material.uniforms[uniform].value
    );
  }

  // a view elsewhere reads the channels again, for its own blocks
  const before = fetchedCells("r");
  store.viewFootprint = {
    latMin: -42,
    latMax: -40,
    lonStart: 170,
    lonSpan: 2,
    centreLat: -41,
    centreLon: 171,
  };
  await wait(200);
  expect(fetchedCells("r")).toBeGreaterThan(before);
  for (const channel of ["r", "g", "b"]) {
    expect(fetchedCells(channel)).toBe(fetchedCells("t"));
  }
  // no composite is left on a face the level no longer draws
  const drawn = scene.current!.children as typeof meshes;
  for (const mesh of drawn.filter((m) => "rgbLow" in m.material.uniforms)) {
    expect(
      drawn.some((other) => other !== mesh && other.geometry === mesh.geometry)
    ).toBe(true);
  }
  scope.stop();
});

it("searches a sorted cell coordinate instead of reading it whole", async () => {
  // order 12 below one order-2 cell: 4^10 stored cells, over the view budget
  // (ids small enough for the float32 values to hold them exactly)
  const parent = 2 * 4 ** 10;
  stored.fine = {
    level: 12,
    cells: Array.from({ length: 4 ** 10 }, (_, index) => parent + index),
  };
  stored.coarse = { level: 3 };
  using parents = new Grid({ scheme: "nested", level: 2 });
  const [lon, lat] = parents.healpixToLonLat(BigUint64Array.of(2n));
  const { store, scope } = await mount(lat, lon);

  expect(store.wholeLevels).toEqual([]);
  expect(fetchedCells("t")).toBeGreaterThan(0);
  expect(fetchedCells("t")).toBeLessThanOrEqual(DEFAULT_MAX_VIEW_CELLS);
  // some coordinate chunks, not all sixteen
  expect(fetchedCells("cell")).toBeLessThan(4 ** 10);
  // a point off the corner the four middle cells share
  expect(hover.lookup!(lat + 0.01, lon + 0.013)!.value).toBe(
    cellAt(12, lat + 0.01, lon + 0.013) + 1
  );
  scope.stop();
});

it("loads a level with an unsorted cell coordinate whole", async () => {
  const cells = Array.from({ length: 4 ** 10 }, (_, index) => index);
  [cells[0], cells[1]] = [cells[1], cells[0]];
  stored.fine = { level: 12, cells };
  stored.coarse = { level: 3 };
  const { store, scope } = await mount(0, 45);

  expect(store.wholeLevels).toEqual([0]);
  expect(fetchedCells("t")).toBe(4 ** 10);
  scope.stop();
});

it("loads a variable outside the level groups whole, without a backdrop", async () => {
  // a sorted cell coordinate, over the view budget, that could be searched
  stored.fine = {
    level: 12,
    cells: Array.from({ length: 4 ** 10 }, (_, index) => 2 * 4 ** 10 + index),
  };
  stored.coarse = { level: 3 };
  const { store, scope } = await mount(0, 45, true);

  expect(fetchedCells("t")).toBe(4 ** 10);
  expect(fetches.some(({ dataset }) => dataset === "coarse")).toBe(false);
  expect(
    (scene.current!.children as THREE.Mesh[]).every(
      (mesh) => mesh.renderOrder === 0
    )
  ).toBe(true);
  expect(store.viewLoading).toBe(false);
  scope.stop();
});

it("keeps the window of a view too large for the budget while the camera stays near", async () => {
  stored.fine = { level: 9 };
  stored.coarse = { level: 3 };
  const { store, scope } = await mount(11, 31);
  // the globe from far out: a hemisphere, four times the budget
  const hemisphere = (lat: number, lon: number) => ({
    latMin: Math.max(lat - 88, -90),
    latMax: Math.min(lat + 88, 90),
    lonStart: -180,
    lonSpan: 360,
    centreLat: lat,
    centreLon: lon,
  });
  const settle = async () => {
    await wait(50);
    while (store.loading) {
      await wait(20);
    }
  };
  for (const [lat, lon] of [
    [51.3543, -36.5647],
    [-51.3543, -36.5647],
    [0, 0],
    [20, 10],
    [90, 0],
  ]) {
    store.viewFootprint = hemisphere(lat, lon);
    await settle();
    const loaded = fetches.length;
    expect(loaded, `${lat}°N ${lon}°E`).toBeGreaterThan(0);
    fetches.length = 0;
    // the window just loaded covers the view, also after a small move
    store.viewFootprint = hemisphere(lat === 90 ? 89.9 : lat + 0.1, lon + 0.1);
    await settle();
    expect(fetches, `${lat}°N ${lon}°E`).toEqual([]);
  }
  scope.stop();
}, 30_000);

/** Capture the vector field that streamlines are drawn from. */
function captureField() {
  return vi.spyOn(StreamlineParticleLayer, "create").mockImplementation(
    async () =>
      ({
        object: new THREE.Object3D(),
        dispose: vi.fn(),
        updateProjection: vi.fn(),
        setRenderOrder: vi.fn(),
        setOpacity: vi.fn(),
      }) as unknown as TParticleLayer
  );
}

it.each([false, true])(
  "draws streamlines from the cells of a whole level (sparse: %s)",
  async (sparse) => {
    const create = captureField();
    const shown = cellAt(3, 11, 5);
    stored.fine = { level: 9 };
    stored.coarse = {
      level: 3,
      // the 64 cells of one face
      cells: sparse
        ? Array.from({ length: 64 }, (_, i) => shown - (shown % 64) + i)
        : undefined,
    };
    const { store, sources, scope } = await mount(11, 5);
    const { grid } = sources.levels[1];
    Object.assign(sources.levels[1].datasources, { u: grid, v: grid });
    sources.selectedLevel = 1;
    await wait(150);
    store.setStreamlineLayerEnabled(true);
    await vi.waitFor(() => expect(create).toHaveBeenCalled());
    const field = create.mock.lastCall![0];
    expect(field.sample(11, 5)).toMatchObject({
      u: -(shown + 1),
      v: -(shown + 1),
    });
    if (sparse) {
      expect(field.sample(-41, 171)).toBeUndefined();
    }
    scope.stop();
    create.mockRestore();
  }
);
