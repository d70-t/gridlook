// Data-space picking for GeoJSON layers: the scene raycaster already inverts
// the pointer to lat/lon (useGridScene's hoveredGeoPoint), so feature lookup
// runs over the source FeatureCollection. This stays correct across
// projection switches, where the meshes' CPU-side positions are stale (only
// shader uniforms update on projection change).
// Polygons: an even-odd test on the same planar rings the fill is
// triangulated from (planarFillRings: edge-by-edge unwrapped, pole-augmented),
// so a feature picks exactly where its fill is drawn. Lines and points have
// no area and are picked within a tolerance around the pointer.

import * as d3 from "d3-geo";
import type { Feature, FeatureCollection, Position } from "geojson";

import { ProjectionHelper } from "../projection/projectionUtils.ts";

import { unwrapLongitude } from "./geojson.ts";
import {
  featureLines,
  featurePoints,
  featurePolygons,
} from "./geojsonGeometry.ts";
import { planarFillRings } from "./geojsonPolygons.ts";

import { degToRad, radToDeg } from "@/utils/angles.ts";

type TPickBounds = {
  // query longitudes unwrap against this before any test
  referenceLon: number;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
};

type TPickPolygon = TPickBounds & {
  featureIndex: number;
  // the pole the outer ring encloses, if any; that point lies on the planar
  // contour's polar edge, so it is matched explicitly
  pole: number | null;
  // outer contour then holes, longitudes pre-unwrapped
  rings: number[][][];
};

type TPickLine = TPickBounds & {
  featureIndex: number;
  // longitudes unwrapped vertex by vertex, as the line is drawn
  coordinates: number[][];
};

type TPickPoint = { featureIndex: number; lon: number; lat: number };

type TPickIndex = {
  polygons: TPickPolygon[];
  lines: TPickLine[];
  points: TPickPoint[];
};

const pickIndexCache = new WeakMap<FeatureCollection, TPickIndex>();

function boundsOf(coordinates: number[][]): TPickBounds {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of coordinates) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return {
    referenceLon: (minLon + maxLon) / 2,
    minLon,
    maxLon,
    minLat,
    maxLat,
  };
}

function buildPickPolygon(
  featureIndex: number,
  rings: Position[][]
): TPickPolygon | null {
  const planar = planarFillRings(rings as number[][][]);
  if (!planar) {
    return null;
  }
  const contour = planar[0];
  return {
    featureIndex,
    // a pole-augmented contour is the only way a vertex reaches +/-90
    pole: contour.find(([, lat]) => Math.abs(lat) === 90)?.[1] ?? null,
    rings: planar,
    ...boundsOf(contour),
  };
}

function buildPickLine(
  featureIndex: number,
  line: Position[]
): TPickLine | null {
  const coordinates: number[][] = [];
  for (const [lon, lat] of line) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      continue;
    }
    const normalizedLon = ProjectionHelper.normalizeLongitude(lon);
    const previous = coordinates.length
      ? coordinates[coordinates.length - 1][0]
      : normalizedLon;
    coordinates.push([unwrapLongitude(normalizedLon, previous), lat]);
  }
  return coordinates.length < 2
    ? null
    : { featureIndex, coordinates, ...boundsOf(coordinates) };
}

function buildPickIndex(collection: FeatureCollection): TPickIndex {
  const index: TPickIndex = { polygons: [], lines: [], points: [] };
  for (const [featureIndex, feature] of collection.features.entries()) {
    for (const rings of featurePolygons(feature)) {
      const polygon = buildPickPolygon(featureIndex, rings);
      if (polygon) {
        index.polygons.push(polygon);
      }
    }
    for (const coordinates of featureLines(feature)) {
      const line = buildPickLine(featureIndex, coordinates);
      if (line) {
        index.lines.push(line);
      }
    }
    for (const [lon, lat] of featurePoints(feature)) {
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        index.points.push({ featureIndex, lon, lat });
      }
    }
  }
  return index;
}

// even-odd ray cast in unwrapped-longitude space; both `lon` and the ring are
// pre-unwrapped against the polygon's reference longitude
function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

// `lonTolerance` and `latTolerance` widen the box, in degrees
function inBounds(
  bounds: TPickBounds,
  lon: number,
  lat: number,
  lonTolerance = 0,
  latTolerance = 0
) {
  return (
    lat >= bounds.minLat - latTolerance &&
    lat <= bounds.maxLat + latTolerance &&
    lon >= bounds.minLon - lonTolerance &&
    lon <= bounds.maxLon + lonTolerance
  );
}

function polygonContainsPoint(polygon: TPickPolygon, lat: number, lon: number) {
  if (polygon.pole !== null && lat === polygon.pole) {
    return true;
  }
  let unwrapped = unwrapLongitude(lon, polygon.referenceLon);
  // The contour around a pole spans a full turn, with the same meridian at
  // both ends; the ray cast takes a point on it at the west end only.
  if (polygon.pole !== null && unwrapped >= polygon.maxLon) {
    unwrapped -= 360;
  }
  if (
    !inBounds(polygon, unwrapped, lat) ||
    !pointInRing(unwrapped, lat, polygon.rings[0])
  ) {
    return false;
  }
  for (let i = 1; i < polygon.rings.length; i++) {
    if (pointInRing(unwrapped, lat, polygon.rings[i])) {
      return false;
    }
  }
  return true;
}

// Lines are drawn straight in the lon/lat plane (see
// densifyGeographicPolyline), so the distance is taken there, with
// longitudes shortened to the pointer's latitude.
function lineIsNear(
  line: TPickLine,
  lat: number,
  lon: number,
  tolerance: number
) {
  const lonScale = Math.max(Math.cos(degToRad(lat)), 1e-6);
  const unwrapped = unwrapLongitude(lon, line.referenceLon);
  if (!inBounds(line, unwrapped, lat, tolerance / lonScale, tolerance)) {
    return false;
  }
  for (let i = 0; i + 1 < line.coordinates.length; i++) {
    const ax = (line.coordinates[i][0] - unwrapped) * lonScale;
    const ay = line.coordinates[i][1] - lat;
    const dx = (line.coordinates[i + 1][0] - unwrapped) * lonScale - ax;
    const dy = line.coordinates[i + 1][1] - lat - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t =
      lengthSquared === 0
        ? 0
        : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSquared));
    if (Math.hypot(ax + t * dx, ay + t * dy) <= tolerance) {
      return true;
    }
  }
  return false;
}

function pointIsNear(
  point: TPickPoint,
  lat: number,
  lon: number,
  tolerance: number
) {
  return (
    Math.abs(point.lat - lat) <= tolerance &&
    radToDeg(d3.geoDistance([point.lon, point.lat], [lon, lat])) <= tolerance
  );
}

/**
 * Find the topmost feature at the given point. Points draw above lines and
 * lines above fills, and within each features later in the collection draw
 * above earlier ones, so the last match of the topmost kind wins. Lines and
 * points match within `toleranceDegrees` of great-circle arc around the
 * pointer.
 *
 * ponytail: every pointer move walks all polygons, lines and points of the
 * collection, with only a per-part lat/lon bbox as a prefilter (the cache
 * holds those boxes, not a spatial index). This and the triangulation are why
 * a collection is limited to MAX_GEOJSON_LAYER_BYTES. A uniform grid or
 * R-tree over the boxes is the upgrade once collections grow past a few
 * thousand features.
 */
export function findGeoJsonFeatureAtPoint(
  collection: FeatureCollection,
  lat: number,
  lon: number,
  toleranceDegrees = 0
): Feature | null {
  let index = pickIndexCache.get(collection);
  if (!index) {
    index = buildPickIndex(collection);
    pickIndexCache.set(collection, index);
  }
  // the index is in feature order, so scanning backwards hits the topmost
  // feature first and can stop there
  for (let i = index.points.length - 1; i >= 0; i--) {
    if (pointIsNear(index.points[i], lat, lon, toleranceDegrees)) {
      return collection.features[index.points[i].featureIndex];
    }
  }
  for (let i = index.lines.length - 1; i >= 0; i--) {
    if (lineIsNear(index.lines[i], lat, lon, toleranceDegrees)) {
      return collection.features[index.lines[i].featureIndex];
    }
  }
  for (let i = index.polygons.length - 1; i >= 0; i--) {
    if (polygonContainsPoint(index.polygons[i], lat, lon)) {
      return collection.features[index.polygons[i].featureIndex];
    }
  }
  return null;
}
