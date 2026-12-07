import * as zarr from "zarrita";

import {
  findCoordinateTimeDimensions,
  findProjectedXYNames,
  getCRSWkt,
  getLatLonData,
  isLatitudeName,
  isLongitudeName,
  isPolarStereographicCRS,
} from "./coordinateVariables.ts";
import { isGeoZarrAttrs } from "./geoZarr.ts";
import { currentLevel } from "./levels.ts";
import { getTriangularMesh } from "./triangularMesh.ts";
import { ZarrDataManager } from "./ZarrDataManager.ts";

import type { TSources, TZarrDggsMetadata } from "@/lib/types/GlobeTypes.ts";

export const GRID_TYPES = {
  REGULAR: "regular",
  HEALPIX: "healpix",
  REGULAR_ROTATED: "regular_rotated",
  TRIANGULAR: "triangular",
  GAUSSIAN_REDUCED: "gaussian_reduced",
  IRREGULAR: "irregular",
  IRREGULAR_DELAUNAY: "irregular_delaunay",
  CURVILINEAR: "curvilinear",
  ERROR: "error",
} as const;

export type T_GRID_TYPES = (typeof GRID_TYPES)[keyof typeof GRID_TYPES];

/* Some grid types can be displayed as others. Maps to array of alternatives. */
export const GRID_TYPE_DISPLAY_OVERRIDES: Partial<
  Record<T_GRID_TYPES, T_GRID_TYPES[]>
> = {
  [GRID_TYPES.REGULAR]: [GRID_TYPES.IRREGULAR, GRID_TYPES.IRREGULAR_DELAUNAY],
  [GRID_TYPES.REGULAR_ROTATED]: [
    GRID_TYPES.IRREGULAR,
    GRID_TYPES.IRREGULAR_DELAUNAY,
  ],
  [GRID_TYPES.CURVILINEAR]: [
    GRID_TYPES.IRREGULAR,
    GRID_TYPES.IRREGULAR_DELAUNAY,
  ],
  [GRID_TYPES.GAUSSIAN_REDUCED]: [
    GRID_TYPES.IRREGULAR,
    GRID_TYPES.IRREGULAR_DELAUNAY,
  ],
  [GRID_TYPES.IRREGULAR]: [GRID_TYPES.IRREGULAR_DELAUNAY],
};

async function checkTriangularGrid(
  datasources: TSources | undefined,
  variable: string
): Promise<T_GRID_TYPES | null> {
  try {
    const gridsource = currentLevel(datasources!).grid;
    const resolvedPath = ZarrDataManager.resolveVariablePath(
      variable,
      "vertex_of_cell"
    );
    await ZarrDataManager.getVariableInfo(
      gridsource,
      resolvedPath,
      datasources?.zarr_format
    );
    return GRID_TYPES.TRIANGULAR;
  } catch {
    try {
      return (await getTriangularMesh(datasources!, variable))
        ? GRID_TYPES.TRIANGULAR
        : null;
    } catch {
      return null;
    }
  }
}

function checkHealpixGrid(crs: zarr.Array<zarr.DataType, zarr.AsyncReadable>) {
  return crs.attrs["grid_mapping_name"] === "healpix";
}

function checkRegularRotatedGrid(
  crs: zarr.Array<zarr.DataType, zarr.AsyncReadable>
) {
  return crs.attrs["grid_mapping_name"] === "rotated_latitude_longitude";
}

// 2-D lat/lon, also per time step, e.g. WRF's XLAT(Time, south_north,
// west_east).
async function checkCurvilinear(
  coordinates: Awaited<ReturnType<typeof getLatLonData>>,
  datasources: TSources,
  variable: string,
  dimensions: string[]
) {
  // const latitudes = latitudesVar.data as Float64Array;
  // const longitudes = longitudesVar.data as Float64Array;

  // const uniqueLatsNum = new Set(latitudes).size;
  // const uniqueLonsNum = new Set(longitudes).size;

  const latitudeDimensions = (coordinates.latitudesAttrs.dimensionNames ??
    []) as string[];
  const longitudeDimensions = (coordinates.longitudesAttrs?.dimensionNames ??
    []) as string[];
  const timeDimensions = await findCoordinateTimeDimensions(
    datasources,
    variable,
    dimensions,
    [...latitudeDimensions, ...longitudeDimensions]
  );
  const countTime = (names: string[]) =>
    timeDimensions.filter((name) => names.includes(name)).length;
  return (
    coordinates.latitudes.shape.length - countTime(latitudeDimensions) === 2 &&
    coordinates.longitudes!.shape.length - countTime(longitudeDimensions) === 2
  );
}

function checkGaussianGrid(latitudes: Float64Array, longitudes: Float64Array) {
  // Quick O(1) check: a Gaussian-reduced grid stores all cells for a given
  // latitude row consecutively, so the first two entries share the same lat.
  // If they differ, this is definitely not a Gaussian-reduced grid.
  if (latitudes.length < 2 || latitudes[0] !== latitudes[1]) {
    return false;
  }
  const uniqueLatsNum = new Set(latitudes).size;
  const uniqueLonsNum = new Set(longitudes).size;

  return (
    uniqueLatsNum * uniqueLonsNum !== latitudes.length * longitudes.length &&
    latitudes[0] === latitudes[1]
  );
}

// A dimension named lat or lon may index a 2-D coordinate of the same name,
// e.g. lat(lon, lat) of a polar grid, which is curvilinear.
async function isMultiDimensionalCoordinate(
  datasources: TSources,
  variable: string,
  dimension: string
) {
  const level = currentLevel(datasources);
  const path = ZarrDataManager.resolveVariablePath(variable, dimension);
  try {
    const coordinate = await ZarrDataManager.getVariableInfo(
      level.datasources[path] ?? level.grid,
      path,
      datasources.zarr_format
    );
    return coordinate.shape.length > 1;
  } catch {
    // a dimension without a coordinate variable still counts by its name
    return false;
  }
}

// Check if grid is regular based on dimension names
// Also accepts lat-only grids (e.g., zonally averaged data)
async function checkRegularGridFromDimensions(
  datasources: TSources,
  varnameSelector: string
): Promise<T_GRID_TYPES | null> {
  const dimensions = await ZarrDataManager.getDimensionNames(
    datasources!,
    varnameSelector
  );

  const latitudeIndex = dimensions.findIndex((dim) => isLatitudeName(dim));
  const longitudeIndex = dimensions.findIndex((dim) => isLongitudeName(dim));
  if (latitudeIndex === -1) {
    return null;
  }
  const axes = [dimensions[latitudeIndex]];
  if (longitudeIndex !== -1) {
    axes.push(dimensions[longitudeIndex]);
  }
  const multiDimensional = await Promise.all(
    axes.map((axis) =>
      isMultiDimensionalCoordinate(datasources, varnameSelector, axis)
    )
  );
  // Otherwise the lat/lon data decides, e.g. curvilinear.
  return multiDimensional.includes(true) ? null : GRID_TYPES.REGULAR;
}

// Check if grid uses projected x/y coordinates (e.g. EPSG:3857 with spatial_ref)
async function determineProjectedXYGridType(
  datasources: TSources,
  variable: string,
  dimensions: string[]
): Promise<T_GRID_TYPES | null> {
  if (!(await findProjectedXYNames(datasources, variable, dimensions))) {
    return null;
  }

  // Other projections reuse the regular renderer's coarse mesh + data texture
  // and are reprojected with proj4 there. Polar stereographic stays
  // curvilinear because a subsampled mesh cell must not span the pole.
  const crsWkt = await getCRSWkt(datasources, variable);
  if (crsWkt && isPolarStereographicCRS(crsWkt)) {
    return GRID_TYPES.CURVILINEAR;
  }
  return GRID_TYPES.REGULAR;
}

// Attempt to determine grid type from CRS information
async function determineGridTypeFromCRS(
  datasources: TSources,
  varnameSelector: string
): Promise<T_GRID_TYPES | null> {
  try {
    const crs = await ZarrDataManager.getCRSInfo(datasources, varnameSelector);

    if (checkHealpixGrid(crs)) {
      return GRID_TYPES.HEALPIX;
    }
    if (checkRegularRotatedGrid(crs)) {
      return GRID_TYPES.REGULAR_ROTATED;
    }
    if (crs.attrs?.grid_mapping_name === "polar_stereographic") {
      return GRID_TYPES.CURVILINEAR;
    }
  } catch {
    // CRS check failed, return null to continue with other checks
  }

  return null;
}

function determineGridTypeFromDGGSZarrConvention(
  metadata: TZarrDggsMetadata
): T_GRID_TYPES | null {
  if (metadata["name"] !== "healpix") {
    // unsupported DGGS, for now
    return GRID_TYPES.ERROR;
  }

  return GRID_TYPES.HEALPIX;
}

async function determineGridTypeFromZarrConvention(
  datasources: TSources,
  varnameSelector: string
): Promise<T_GRID_TYPES | null> {
  const group = await ZarrDataManager.getParentGroup(
    datasources,
    varnameSelector,
    datasources?.zarr_format
  );
  const metadata = group.attrs;

  if (!("zarr_conventions" in metadata)) {
    return null;
  }

  const dggsMetadata: TZarrDggsMetadata | unknown = metadata["dggs"];
  if (dggsMetadata) {
    return determineGridTypeFromDGGSZarrConvention(
      dggsMetadata as TZarrDggsMetadata
    );
  }

  return null;
}

// GeoZarr: the `spatial` and `proj` conventions on the array or inherited
// from its parent group describe a projected regular grid.
async function determineGridTypeFromGeoZarr(
  datasources: TSources,
  varnameSelector: string
): Promise<T_GRID_TYPES | null> {
  let attrs: Record<string, unknown>;
  try {
    const [array, group] = await Promise.all([
      ZarrDataManager.getVariableInfo(
        ZarrDataManager.getDatasetSource(datasources, varnameSelector),
        varnameSelector,
        datasources.zarr_format
      ),
      ZarrDataManager.getParentGroup(
        datasources,
        varnameSelector,
        datasources.zarr_format
      ),
    ]);
    attrs = { ...group.attrs, ...array.attrs };
  } catch {
    // Without readable metadata the other checks decide.
    return null;
  }
  if (!isGeoZarrAttrs(attrs)) {
    return null;
  }
  // As for projected x/y grids: polar stereographic stays curvilinear.
  const crsWkt = await getCRSWkt(datasources, varnameSelector);
  return crsWkt && isPolarStereographicCRS(crsWkt)
    ? GRID_TYPES.CURVILINEAR
    : GRID_TYPES.REGULAR;
}

// Determine grid type from lat/lon data analysis
async function determineGridTypeFromData(
  datasources: TSources,
  varnameSelector: string
): Promise<T_GRID_TYPES | null> {
  const dimensions = await ZarrDataManager.getDimensionNames(
    datasources!,
    varnameSelector
  );

  try {
    const datavar = await ZarrDataManager.getVariableInfo(
      ZarrDataManager.getDatasetSource(datasources!, varnameSelector),
      varnameSelector,
      datasources?.zarr_format
    );

    const coordinates = await getLatLonData(
      varnameSelector,
      datavar,
      datasources
    );
    const { latitudes, longitudes } = coordinates;
    if (latitudes === null || longitudes === null) {
      return null; // Cannot determine grid type without lat/lon data
    }
    const latitudesData = latitudes.data as Float64Array;
    const longitudesData = longitudes.data as Float64Array;

    if (
      await checkCurvilinear(
        coordinates,
        datasources,
        varnameSelector,
        dimensions
      )
    ) {
      return GRID_TYPES.CURVILINEAR;
    }
    if (checkGaussianGrid(latitudesData, longitudesData)) {
      return GRID_TYPES.GAUSSIAN_REDUCED;
    }
    // as long as we have lat/lon pairs, we can very likely display something as
    // an irregular grid
    return GRID_TYPES.IRREGULAR;
  } catch {
    return await determineProjectedXYGridType(
      datasources,
      varnameSelector,
      dimensions
    );
  }
}

export async function getGridType(
  sourceValid: boolean,
  varnameSelector: string,
  datasources: TSources | undefined,
  logError: (maybeError: unknown, context?: string) => void
): Promise<T_GRID_TYPES> {
  // FIXME: This is a clumsy hack to distinguish between different
  // grid types.
  if (!sourceValid) {
    return GRID_TYPES.ERROR;
  }

  const gridDetectionFunctions: ((
    datasources: TSources,
    varnameSelector: string
  ) => Promise<T_GRID_TYPES | null>)[] = [
    // Check triangular grids
    checkTriangularGrid,
    // Check CRS-based grid types
    determineGridTypeFromCRS,
    // zarr convention metadata
    determineGridTypeFromZarrConvention,
    determineGridTypeFromGeoZarr,
    checkRegularGridFromDimensions,
    determineGridTypeFromData,
  ];

  try {
    for (const gridDetectionFunction of gridDetectionFunctions) {
      const gridType = await gridDetectionFunction(
        datasources!,
        varnameSelector
      );
      if (gridType) {
        return gridType;
      }
    }

    logError("No matching grid type found", "Could not determine grid type");
    return GRID_TYPES.ERROR;
  } catch (error) {
    logError(error, "Could not determine grid type");
    return GRID_TYPES.ERROR;
  }
}
