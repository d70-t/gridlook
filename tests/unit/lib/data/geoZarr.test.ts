import { beforeEach, expect, it, vi } from "vitest";

import {
  findProjectedXYNames,
  getCRSWkt,
  hasTrailingProjectedXYDimensions,
  loadGridAxes,
} from "@/lib/data/coordinateVariables.ts";
import { getGridType, GRID_TYPES } from "@/lib/data/gridTypeDetector.ts";
import { ZarrDataManager } from "@/lib/data/ZarrDataManager.ts";
import { ZARR_FORMAT, type TSources } from "@/lib/types/GlobeTypes.ts";

vi.mock("@/lib/data/epsgDatabase.ts", () => ({
  loadEPSGDatabase: vi.fn(async () => {
    throw new Error("offline");
  }),
}));
vi.mock("@/lib/data/ZarrDataManager.ts", () => ({
  ZarrDataManager: {
    getCRSInfo: vi.fn(),
    getDatasetGroup: vi.fn(),
    getDatasetSource: vi.fn(),
    getDimensionNames: vi.fn(),
    getParentGroup: vi.fn(),
    getVariableDataFromArray: vi.fn(),
    getVariableInfo: vi.fn(),
    getVariableInfoByDatasetSources: vi.fn(),
    resolveVariablePath: vi.fn((_context: string, name: string) => name),
  },
}));

type TMockArray = {
  attrs: Record<string, unknown>;
  shape: number[];
  dimensionNames?: string[];
  values?: number[];
};

const VARIABLE = "temperature";
// 0.25° cells of a 4 × 8 array covering 10°E–12°E, 50°N–51°N.
const GEOZARR_ATTRS = {
  "spatial:dimensions": ["y", "x"],
  "spatial:transform": [0.25, 0, 10, 0, -0.25, 51],
  "spatial:bbox": [10, 50, 12, 51],
  "proj:code": "EPSG:4326",
};

const SOURCES: TSources = {
  ["zarr_format"]: ZARR_FORMAT.V3,
  levels: [
    {
      grid: { store: "store", dataset: "dataset" },
      time: { store: "store", dataset: "dataset" },
      datasources: { [VARIABLE]: { store: "store", dataset: "dataset" } },
    },
  ],
};

function mockStore(
  arrays: Record<string, TMockArray>,
  groupAttrs: Record<string, unknown> = {}
) {
  const asArray = (array: TMockArray) =>
    array as unknown as Awaited<
      ReturnType<typeof ZarrDataManager.getVariableInfo>
    >;
  vi.mocked(ZarrDataManager.getVariableInfo).mockImplementation(
    async (_source, name) => {
      if (!(name in arrays)) {
        throw new Error(`No variable ${name}`);
      }
      return asArray(arrays[name]);
    }
  );
  vi.mocked(ZarrDataManager.getVariableInfoByDatasetSources).mockImplementation(
    async (_sources, name) => asArray(arrays[name])
  );
  vi.mocked(ZarrDataManager.getVariableDataFromArray).mockImplementation(
    async (array) => {
      const { values, shape } = array as unknown as TMockArray;
      return { data: new Float32Array(values!), shape, stride: [1] } as Awaited<
        ReturnType<typeof ZarrDataManager.getVariableDataFromArray>
      >;
    }
  );
  vi.mocked(ZarrDataManager.getParentGroup).mockResolvedValue({
    attrs: groupAttrs,
  } as Awaited<ReturnType<typeof ZarrDataManager.getParentGroup>>);
}

beforeEach(() => {
  vi.mocked(ZarrDataManager.getCRSInfo).mockRejectedValue(new Error("No CRS"));
  vi.mocked(ZarrDataManager.getDatasetGroup).mockRejectedValue(
    new Error("No group")
  );
  vi.mocked(ZarrDataManager.getDatasetSource).mockImplementation(
    (sources, name) => sources.levels[0].datasources[name]
  );
  vi.mocked(ZarrDataManager.getDimensionNames).mockResolvedValue(["y", "x"]);
});

it("detects a regular grid from GeoZarr conventions on the array", async () => {
  mockStore({ [VARIABLE]: { attrs: GEOZARR_ATTRS, shape: [4, 8] } });
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.REGULAR
  );
});

it("inherits the conventions from the parent group", async () => {
  mockStore({ [VARIABLE]: { attrs: {}, shape: [4, 8] } }, GEOZARR_ATTRS);
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.REGULAR
  );
});

it("ignores a store without the proj convention", async () => {
  const spatialOnly = { ...GEOZARR_ATTRS, "proj:code": undefined };
  mockStore({ [VARIABLE]: { attrs: spatialOnly, shape: [4, 8] } });
  vi.mocked(ZarrDataManager.getDimensionNames).mockResolvedValue(["j", "i"]);
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.ERROR
  );
});

it("reads coordinate arrays when the store has them", async () => {
  mockStore({
    [VARIABLE]: { attrs: GEOZARR_ATTRS, shape: [2, 2] },
    x: { attrs: {}, shape: [2], values: [1, 2] },
    y: { attrs: {}, shape: [2], values: [3, 4] },
  });
  const { x, y } = await loadGridAxes(SOURCES, VARIABLE, ["y", "x"]);
  expect([...x]).toEqual([1, 2]);
  expect([...y]).toEqual([3, 4]);
});

it("synthesises the axes from the transform without coordinate arrays", async () => {
  mockStore({ [VARIABLE]: { attrs: GEOZARR_ATTRS, shape: [4, 8] } });
  const { x, y } = await loadGridAxes(SOURCES, VARIABLE, ["y", "x"]);
  expect([...x]).toEqual([
    10.125, 10.375, 10.625, 10.875, 11.125, 11.375, 11.625, 11.875,
  ]);
  expect([...y]).toEqual([50.875, 50.625, 50.375, 50.125]);
});

it("places node-registered values on the grid lines", async () => {
  mockStore({
    [VARIABLE]: {
      attrs: { ...GEOZARR_ATTRS, "spatial:registration": "node" },
      shape: [2, 3],
    },
  });
  const { x, y } = await loadGridAxes(SOURCES, VARIABLE, ["y", "x"]);
  expect([...x]).toEqual([10, 10.25, 10.5]);
  expect([...y]).toEqual([51, 50.75]);
});

it("still fails without coordinates and without an axis-aligned transform", async () => {
  mockStore({
    [VARIABLE]: {
      attrs: {
        ...GEOZARR_ATTRS,
        "spatial:transform": [0.25, 0.1, 10, 0, -0.25, 51],
      },
      shape: [4, 8],
    },
  });
  await expect(loadGridAxes(SOURCES, VARIABLE, ["y", "x"])).rejects.toThrow(
    "No variable y"
  );
});

it("names the projected axes from spatial:dimensions when they are not x/y", async () => {
  const dimensions = ["time", "northing", "easting"];
  const utm = {
    "spatial:dimensions": ["northing", "easting"],
    "spatial:transform": [1000, 0, 500000, 0, -1000, 4650000],
    "proj:code": "EPSG:32612",
  };
  mockStore({ [VARIABLE]: { attrs: utm, shape: [1, 2, 3] } });
  vi.mocked(ZarrDataManager.getDimensionNames).mockResolvedValue(dimensions);
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.REGULAR
  );
  expect(await findProjectedXYNames(SOURCES, VARIABLE, dimensions)).toEqual({
    xName: "easting",
    yName: "northing",
  });
  expect(
    await hasTrailingProjectedXYDimensions(SOURCES, VARIABLE, dimensions)
  ).toBe(true);
  const { x, y } = await loadGridAxes(SOURCES, VARIABLE, dimensions);
  expect([...x]).toEqual([500500, 501500, 502500]);
  expect([...y]).toEqual([4649500, 4648500]);
  // Dimensions the convention does not name stay with the other checks.
  expect(
    await findProjectedXYNames(SOURCES, VARIABLE, ["lat", "lon"])
  ).toBeNull();
});

it("takes a CRS declared only on the parent group", async () => {
  const polar = {
    ...GEOZARR_ATTRS,
    "proj:code": undefined,
    "proj:wkt2": "+proj=stere +lat_0=90 +lat_ts=70 +lon_0=-45 +datum=WGS84",
  };
  mockStore({ [VARIABLE]: { attrs: {}, shape: [4, 8] } }, polar);
  // The dataset root, above the parent group, names no CRS.
  vi.mocked(ZarrDataManager.getDatasetGroup).mockResolvedValue({
    attrs: {},
  } as Awaited<ReturnType<typeof ZarrDataManager.getDatasetGroup>>);
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.CURVILINEAR
  );
});

it.each([
  ["names a tile matrix set", { ["tile_matrix_set"]: "WebMercatorQuad" }],
  ["has an empty layout", { layout: [] }],
])("accepts a group whose multiscales %s", async (_case, multiscales) => {
  const pyramid = { ...GEOZARR_ATTRS, multiscales };
  mockStore({ [VARIABLE]: { attrs: {}, shape: [4, 8] } }, pyramid);
  const { x } = await loadGridAxes(SOURCES, VARIABLE, ["y", "x"]);
  expect(x[0]).toBe(10.125);
});

it("accepts a transform given only by the levels of a multiscales layout", async () => {
  const { "spatial:transform": transform, ...shared } = GEOZARR_ATTRS;
  const pyramid = {
    ...shared,
    multiscales: { layout: [{ asset: "0", "spatial:transform": transform }] },
  };
  mockStore({ [VARIABLE]: { attrs: {}, shape: [4, 8] } }, pyramid);
  expect(await findProjectedXYNames(SOURCES, VARIABLE, ["y", "x"])).toEqual({
    xName: "x",
    yName: "y",
  });
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.REGULAR
  );
});

it("fails rather than drop a CRS it cannot look up", async () => {
  // not built into proj4, so it takes the EPSG database
  const attrs = { ...GEOZARR_ATTRS, "proj:code": "EPSG:3413" };
  mockStore({ [VARIABLE]: { attrs, shape: [4, 8] } });
  await expect(getCRSWkt(SOURCES, VARIABLE)).rejects.toThrow("offline");
  const logError = vi.fn();
  expect(await getGridType(true, VARIABLE, SOURCES, logError)).toBe(
    GRID_TYPES.ERROR
  );
  expect(logError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "offline" }),
    "Could not determine grid type"
  );
});

it("opens what does not need the CRS it cannot look up", async () => {
  // ETRS89 in degrees: lat/lon axes are drawn as they are
  const attrs = {
    ...GEOZARR_ATTRS,
    "spatial:dimensions": ["lat", "lon"],
    "proj:code": "EPSG:4258",
  };
  mockStore({ [VARIABLE]: { attrs, shape: [4, 8] } });
  vi.mocked(ZarrDataManager.getDimensionNames).mockResolvedValue([
    "lat",
    "lon",
  ]);
  expect(await getGridType(true, VARIABLE, SOURCES, vi.fn())).toBe(
    GRID_TYPES.REGULAR
  );
});

it("falls back to the grid mapping for a CRS it cannot look up", async () => {
  const attrs = {
    "proj:code": "EPSG:3413",
    ["grid_mapping_name"]: "polar_stereographic",
    ["latitude_of_projection_origin"]: 90,
    ["straight_vertical_longitude_from_pole"]: -45,
    ["standard_parallel"]: 70,
  };
  mockStore({ [VARIABLE]: { attrs, shape: [4, 8] } });
  expect(await getCRSWkt(SOURCES, VARIABLE)).toContain("+proj=stere");
});
