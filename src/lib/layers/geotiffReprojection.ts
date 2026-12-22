// Pure helpers for draping projected GeoTIFFs (UTM, Lambert, polar
// stereographic, ...): read the CRS from the geokeys, resolve it like the
// data grids do, build lon/lat transforms and triangulate the image into a
// lon/lat mesh with texture UVs.

import {
  RasterReprojector,
  type InitialTriangulation,
} from "@developmentseed/raster-reproject";
import proj4 from "proj4";

import { resolveEpsgCode } from "@/lib/data/crsLookup.ts";
import { nearestEquivalentLongitude } from "@/utils/earth.ts";
import { clamp } from "@/utils/math.ts";

export const GeoTiffModelType = {
  PROJECTED: 1,
  GEOGRAPHIC: 2,
} as const;
export type TGeoTiffModelType =
  (typeof GeoTiffModelType)[keyof typeof GeoTiffModelType];

const GEOTIFF_USER_DEFINED = 32767;
// Seed cells are at most this many degrees wide so the GPU's per-vertex map
// projection stays accurate inside each triangle, like the <= 2 degree line
// densification in gpuProjectedLines.
const SEED_CELL_DEGREES = 2;
const MAX_SEED_CELLS = 90;
const MAX_MESH_ERROR_PIXELS = 0.5;
const MAX_MESH_ITERATIONS = 50000;

export const POLE_GEOTIFF_MESSAGE =
  "GeoTIFF layers that contain a pole are not supported yet; crop the raster below the pole before uploading.";

export type TGeoTiffGeoKeys = Partial<Record<string, unknown>>;

export type TCrsTransform = {
  toLonLat(x: number, y: number): [number, number];
  fromLonLat(lon: number, lat: number): [number, number];
};

export type TRasterGeometry = {
  width: number;
  height: number;
  /** Projected coordinates of the top-left image corner. */
  origin: [number, number];
  /** Projected size of one pixel; the y resolution is usually negative. */
  resolution: [number, number];
};

export type TReprojectionMesh = {
  /** Vertex lat/lon pairs in degrees, longitudes unwrapped around the image. */
  latLon: Float32Array;
  /** Vertex texture coordinates with v = 0 at the bottom image row. */
  uv: Float32Array;
  /** Triangle vertex indices, 3 per triangle. */
  triangles: number[];
};

/**
 * EPSG code of a projected GeoTIFF; `undefined` for geographic rasters and
 * for user-defined projections that carry no code.
 */
export function getProjectedEpsgCode(
  geoKeys: TGeoTiffGeoKeys | null
): number | undefined {
  const modelType = Number(geoKeys?.GTModelTypeGeoKey);
  const code = Number(geoKeys?.ProjectedCSTypeGeoKey);
  if (
    modelType === (GeoTiffModelType.GEOGRAPHIC satisfies TGeoTiffModelType) ||
    !Number.isInteger(code) ||
    code === GEOTIFF_USER_DEFINED
  ) {
    return undefined;
  }
  return code;
}

/**
 * The CRS of a projected GeoTIFF as a string proj4 accepts, resolved through
 * the same EPSG lookup as the data grids; `null` for geographic rasters,
 * user-defined projections and codes the EPSG database does not know.
 */
export async function lookupGeoTiffCRS(
  geoKeys: TGeoTiffGeoKeys | null
): Promise<string | null> {
  const code = getProjectedEpsgCode(geoKeys);
  return code === undefined ? null : await resolveEpsgCode(code);
}

/** Lon/lat transforms for a CRS string proj4 accepts (EPSG name, WKT, PROJ). */
export function createCrsTransform(crs: string): TCrsTransform {
  const converter = proj4(crs, "EPSG:4326");
  return {
    toLonLat: (x, y) => converter.forward([x, y]) as [number, number],
    fromLonLat: (lon, lat) => converter.inverse([lon, lat]) as [number, number],
  };
}

/**
 * Regular grid over the UV square, split along one diagonal, with halfedges.
 * Triangles wind like the reprojector's own rectangle seed (positive
 * `orient` in UV space); the opposite winding makes its Delaunay
 * legalization flip the wrong edges and the refinement never converges.
 */
export function triangulateGrid(
  cols: number,
  rows: number
): InitialTriangulation {
  const uvs: number[] = [];
  const triangles: number[] = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      uvs.push(col / cols, row / rows);
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const a = row * (cols + 1) + col;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      triangles.push(a, d, b, a, c, d);
    }
  }
  const edgeIndex = new Map<string, number>();
  for (let edge = 0; edge < triangles.length; edge++) {
    const next = edge % 3 === 2 ? edge - 2 : edge + 1;
    edgeIndex.set(`${triangles[edge]},${triangles[next]}`, edge);
  }
  const halfedges = triangles.map((_, edge) => {
    const next = edge % 3 === 2 ? edge - 2 : edge + 1;
    return edgeIndex.get(`${triangles[next]},${triangles[edge]}`) ?? -1;
  });
  return { uvs, triangles, halfedges };
}

function clampCells(spanDegrees: number) {
  const cells = Math.ceil(spanDegrees / SEED_CELL_DEGREES);
  return clamp(cells, 1, MAX_SEED_CELLS);
}

/** A seed grid sized to the lon/lat span of the raster's corners. */
function seedTriangulation(corners: [number, number][]) {
  let lonSpan = 0;
  let latSpan = 0;
  for (const a of corners) {
    for (const b of corners) {
      lonSpan = Math.max(lonSpan, Math.abs(a[0] - b[0]));
      latSpan = Math.max(latSpan, Math.abs(a[1] - b[1]));
    }
  }
  return triangulateGrid(clampCells(lonSpan), clampCells(latSpan));
}

/** Pixel centres to CRS coordinates and back. */
function pixelTransforms({ origin, resolution }: TRasterGeometry) {
  const pixelToCrs = (px: number, py: number): [number, number] => [
    origin[0] + (px + 0.5) * resolution[0],
    origin[1] + (py + 0.5) * resolution[1],
  ];
  const crsToPixel = (x: number, y: number): [number, number] => [
    (x - origin[0]) / resolution[0] - 0.5,
    (y - origin[1]) / resolution[1] - 0.5,
  ];
  return { pixelToCrs, crsToPixel };
}

/**
 * Triangulate a projected raster into lon/lat vertices with image UVs,
 * refined where linear interpolation deviates from the true projection.
 */
export function buildReprojectionMesh(
  raster: TRasterGeometry,
  transform: TCrsTransform
): TReprojectionMesh {
  const { width, height } = raster;
  const { pixelToCrs, crsToPixel } = pixelTransforms(raster);
  const centerLon = transform.toLonLat(...pixelToCrs(width / 2, height / 2))[0];
  // A raster containing a pole has no continuous longitude unwrapping: the
  // triangles around the pole would span every longitude. Refuse it rather
  // than draw it wrong (the data grid's wrap instances would be the fix).
  for (const poleLat of [90, -90]) {
    const [px, py] = crsToPixel(...transform.fromLonLat(centerLon, poleLat));
    if (px >= -0.5 && px <= width - 0.5 && py >= -0.5 && py <= height - 0.5) {
      throw new Error(POLE_GEOTIFF_MESSAGE);
    }
  }
  const toUnwrappedLonLat = (x: number, y: number): [number, number] => {
    const [lon, lat] = transform.toLonLat(x, y);
    // Mirror longitudes so an exact half-turn falls west of the raster centre.
    return [-nearestEquivalentLongitude(-lon, -centerLon), lat];
  };
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ].map(([px, py]) => toUnwrappedLonLat(...pixelToCrs(px, py)));
  const reprojector = new RasterReprojector(
    {
      forwardTransform: pixelToCrs,
      inverseTransform: crsToPixel,
      forwardReproject: toUnwrappedLonLat,
      inverseReproject: (lon, lat) => transform.fromLonLat(lon, lat),
    },
    width,
    height,
    { initialTriangulation: seedTriangulation(corners) }
  );
  reprojector.run(MAX_MESH_ERROR_PIXELS, {
    maxIterations: MAX_MESH_ITERATIONS,
  });
  if (reprojector.getMaxError() > MAX_MESH_ERROR_PIXELS) {
    // Drawing an unconverged mesh puts the image in the wrong place.
    throw new Error(
      `GeoTIFF reprojection mesh did not converge (${reprojector.getMaxError().toFixed(1)} px error after ${MAX_MESH_ITERATIONS} refinements).`
    );
  }
  return toReprojectionMesh(reprojector, width, height);
}

function toReprojectionMesh(
  reprojector: RasterReprojector,
  width: number,
  height: number
): TReprojectionMesh {
  const vertexCount = reprojector.uvs.length / 2;
  const latLon = new Float32Array(vertexCount * 2);
  const uv = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i++) {
    latLon[i * 2] = reprojector.exactOutputPositions[i * 2 + 1];
    latLon[i * 2 + 1] = reprojector.exactOutputPositions[i * 2];
    // The reprojector's uv 0..1 spans pixel centers 0..width-1; the texture
    // spans pixel edges, and its v axis points up (THREE flips the canvas).
    uv[i * 2] = (reprojector.uvs[i * 2] * (width - 1) + 0.5) / width;
    uv[i * 2 + 1] =
      1 - (reprojector.uvs[i * 2 + 1] * (height - 1) + 0.5) / height;
  }
  return { latLon, uv, triangles: reprojector.triangles };
}
