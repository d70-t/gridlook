// Filled-polygon geometry for GeoJSON layers. Rings are triangulated in
// lat/lon space (Earcut via THREE.ShapeUtils); the projection runs in the
// vertex shader so fills track globe <-> flat projection switches without
// geometry rebuilds, like the line overlays.
// Longitudes are unwrapped edge by edge, so a ring may span any width up to a
// full turn (antimeridian crossers included) and still be a simple planar
// contour. A ring enclosing a pole (winding ~360 degrees of longitude) is not
// closed in that plane; it is closed by a synthetic edge along the pole
// latitude, which collapses to the pole under projection (see
// poleAugmentedContour). The triangles are then cut along a lon/lat grid, so
// each is small both on the sphere and in longitude (see cutAlongGrid).

import type { FeatureCollection } from "geojson";
import * as THREE from "three";

import { ProjectionHelper } from "../projection/projectionUtils.ts";

import { unwrapLongitude } from "./geojson.ts";
import { featurePolygons } from "./geojsonGeometry.ts";

type TGeometryOptions = {
  radius?: number;
  zOffset?: number;
};

// The triangles of a layer while they are collected: six numbers each (lon,
// lat of the three corners, in the unwrapped lon/lat plane) and the feature
// they belong to. Typed arrays that grow by doubling, as a layer has up to
// MAX_GEOJSON_LAYER_TRIANGLES of them and plain arrays of numbers cost
// several times the memory.
type TFillTriangles = {
  count: number;
  corners: Float64Array;
  featureIndex: Uint32Array;
};

// Unwrap each longitude against the previous vertex, so the ring is a
// continuous path in the lon/lat plane whatever its width. Drops the GeoJSON
// closing vertex for Earcut. The edges are not densified: the cuts along the
// grid shorten them (see cutAlongGrid), and extra vertices on a straight edge
// only make Earcut fan out slivers.
function prepareRing(ring: number[][]): number[][] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed =
    ring.length > 1 &&
    ProjectionHelper.normalizeLongitude(last[0]) ===
      ProjectionHelper.normalizeLongitude(first[0]) &&
    last[1] === first[1];
  const prepared: number[][] = [];
  for (const [rawLon, lat] of closed ? ring.slice(0, -1) : ring) {
    if (!Number.isFinite(rawLon) || !Number.isFinite(lat)) {
      continue;
    }
    const lon = ProjectionHelper.normalizeLongitude(rawLon);
    const previous = prepared.length ? prepared[prepared.length - 1][0] : lon;
    prepared.push([unwrapLongitude(lon, previous), lat]);
  }
  return prepared;
}

// Total signed longitude traversed around the closed ring, summing the
// shortest step between consecutive vertices. ~0 for an ordinary ring; ~+/-360
// when the ring encircles a pole.
function longitudeWinding(ring: number[][]): number {
  let winding = 0;
  for (let i = 0; i < ring.length; i++) {
    let step = ring[(i + 1) % ring.length][0] - ring[i][0];
    while (step > 180) {
      step -= 360;
    }
    while (step < -180) {
      step += 360;
    }
    winding += step;
  }
  return winding;
}

// The pole a ring encircles (+90 or -90), or null for an ordinary ring.
// ponytail: a ring winding a full turn of longitude encloses exactly one pole;
// which one is decided by the sign of the mean latitude, which holds for any
// ring that stays in one hemisphere and for the usual polar-basin shapes.
function enclosedPole(ring: number[][]): number | null {
  if (Math.abs(longitudeWinding(ring)) < 359.9) {
    return null;
  }
  let latSum = 0;
  for (const [, lat] of ring) {
    latSum += lat;
  }
  return latSum >= 0 ? 90 : -90;
}

// Close a pole-enclosing ring (already unwrapped edge by edge, so it spans
// exactly one turn between its first vertex and the shifted copy of it) with
// an edge along the pole latitude back to the start. On the sphere that edge
// collapses to the pole, so the fill covers the polar cap and the rim stays
// the ring. The fill and the picker share this contour.
// ponytail: the contour is simple as long as the ring never crosses its own
// start meridian again, i.e. stays within one turn.
function poleAugmentedContour(ring: number[][], pole: number): number[][] {
  const start = ring[0];
  const endLon = unwrapLongitude(start[0], ring[ring.length - 1][0]);
  return [...ring, [endLon, start[1]], [endLon, pole], [start[0], pole]];
}

function longitudeRange(ring: number[][]) {
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lon] of ring) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
  }
  return { minLon, maxLon };
}

// Sutherland-Hodgman clip of a ring to the longitudes east (or west) of a
// meridian. Where a concave ring comes apart, the pieces stay joined by
// edges along the meridian, which enclose no area.
function clipAtMeridian(ring: number[][], meridian: number, keepEast: boolean) {
  const side = keepEast ? 1 : -1;
  const clipped: number[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const insideA = (a[0] - meridian) * side >= 0;
    if (insideA) {
      clipped.push(a);
    }
    if (insideA !== (b[0] - meridian) * side >= 0) {
      const t = (meridian - a[0]) / (b[0] - a[0]);
      clipped.push([meridian, a[1] + t * (b[1] - a[1])]);
    }
  }
  return clipped;
}

// A pole-enclosing ring is cut open along the meridian of its first vertex
// (see poleAugmentedContour), so a hole lying across that meridian is in two
// parts in the plane: one at each end of the contour. Returns the hole
// shifted by whole turns into the contour's turn, in as many parts as it has
// there, each clipped to the two ends.
function holePartsInTurn(hole: number[][], west: number, east: number) {
  const { minLon, maxLon } = longitudeRange(hole);
  const middle = (minLon + maxLon) / 2;
  const shift = unwrapLongitude(middle, (west + east) / 2) - middle;
  const turns = [shift];
  if (minLon + shift < west) {
    turns.push(shift + 360);
  }
  if (maxLon + shift > east) {
    turns.push(shift - 360);
  }
  return turns
    .map((turn) =>
      clipAtMeridian(
        clipAtMeridian(
          hole.map(([lon, lat]) => [lon + turn, lat]),
          west,
          true
        ),
        east,
        false
      )
    )
    .filter((part) => part.length >= 3);
}

/**
 * The rings of one polygon in the planar lon/lat frame the fill is built in:
 * the outer contour first (pole-augmented when it encircles a pole), then the
 * holes shifted by whole turns into the contour's longitude range. Null when
 * the outer ring is degenerate. Holes that themselves wind around the pole
 * (an annulus) are dropped, so the fill covers the pole instead.
 */
function planarFillRings(rings: number[][][]): number[][][] | null {
  if (rings.length === 0 || rings[0].length < 4) {
    return null;
  }
  const outer = prepareRing(rings[0]);
  if (outer.length < 3) {
    return null;
  }
  const holes = rings
    .slice(1)
    .map(prepareRing)
    .filter((hole) => hole.length >= 3 && enclosedPole(hole) === null);
  const pole = enclosedPole(outer);
  if (pole !== null) {
    const contour = poleAugmentedContour(outer, pole);
    const ends = [contour[0][0], contour[outer.length][0]];
    const west = Math.min(ends[0], ends[1]);
    const east = Math.max(ends[0], ends[1]);
    return [
      contour,
      ...holes.flatMap((hole) => holePartsInTurn(hole, west, east)),
    ];
  }
  const { minLon, maxLon } = longitudeRange(outer);
  const midLon = (minLon + maxLon) / 2;
  const planar = [outer];
  for (const hole of holes) {
    const shift = unwrapLongitude(hole[0][0], midLon) - hole[0][0];
    planar.push(hole.map(([lon, lat]) => [lon + shift, lat]));
  }
  return planar;
}

// The largest fill one layer may have. A million triangles take 132 MB of
// vertex attributes and block the main thread for about 1.3 s while they are
// built; a layer past this is refused rather than left to stall the viewer.
// It admits the most detailed Natural Earth polygons under the size limit
// for files (1:10m states and provinces, 40 MB, 1.77 million triangles).
const MAX_GEOJSON_LAYER_TRIANGLES = 2_000_000;

function tooManyTrianglesError() {
  return new Error(
    `its polygons need more than ${MAX_GEOJSON_LAYER_TRIANGLES.toLocaleString("en-US")} triangles to fill; simplify or split the layer`
  );
}

// Earcut's triangles are cut along the meridians and parallels of this grid,
// so no piece is larger than one cell. That bounds two things.
// Its edges stay under the cell's diagonal, 2.83 deg in the lon/lat plane and
// less on the sphere. The GPU rasterises a flat triangle between the
// projected corners, so the interior of a wide triangle sags below the
// sphere, by 1 - cos(r) for a circumradius r: 3.1e-4 R at r = 1.42 deg. The
// fill is not depth tested, so that sag never hides it under the surface, and
// it is too small to shift the fill visibly against its outline.
// And it spans at most this much longitude, which matters near a pole, where
// a triangle that is small on the sphere can span any longitude and the edge
// along the pole latitude has no length at all: such a triangle is drawn
// between corners far from where its lon/lat edges run.
// Where an edge is cut depends on the edge and the grid alone, so the two
// triangles sharing it are cut alike: the mesh has no T-junctions, whose
// corners would be drawn off the neighbour's edge and open cracks. Cutting
// also keeps the count linear in the area even for Earcut's slivers.
const FILL_GRID_DEGREES = 2;
// A corner this close to a grid line counts as on it: about what the float32
// vertex attributes resolve, so no cut shaves off a sliver they cannot hold.
const GRID_SNAP_DEGREES = 1e-5;

// The grid lines to cut along, named by the index of the coordinate that is
// constant on them: meridians (longitude) or parallels (latitude).
const GRID_LINES = {
  MERIDIANS: 0,
  PARALLELS: 1,
} as const;

type TGridLines = (typeof GRID_LINES)[keyof typeof GRID_LINES];

// Where the edge a-b crosses the grid line at `line`. The ends are ordered
// first, so the crossing is the very same point from whichever triangle of
// the two sharing the edge it is asked.
function gridCrossing(
  a: number[],
  b: number[],
  axis: TGridLines,
  line: number
) {
  const [p, q] =
    a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
  const other =
    axis === GRID_LINES.MERIDIANS ? GRID_LINES.PARALLELS : GRID_LINES.MERIDIANS;
  const t = (line - p[axis]) / (q[axis] - p[axis]);
  const crossing = [0, 0];
  crossing[axis] = line;
  crossing[other] = p[other] + t * (q[other] - p[other]);
  return crossing;
}

// Sutherland-Hodgman cuts of one convex lon/lat polygon along every grid
// line of one kind that runs through it. The pieces are convex and
// boundary-ordered.
function cutAlongGrid(polygon: number[][], axis: TGridLines): number[][][] {
  let min = Infinity;
  let max = -Infinity;
  for (const corner of polygon) {
    min = Math.min(min, corner[axis]);
    max = Math.max(max, corner[axis]);
  }
  const pieces: number[][][] = [];
  let rest = polygon;
  for (
    let index = Math.floor(min / FILL_GRID_DEGREES) + 1;
    index * FILL_GRID_DEGREES < max;
    index++
  ) {
    const line = index * FILL_GRID_DEGREES;
    const before: number[][] = [];
    const after: number[][] = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      const b = rest[(i + 1) % rest.length];
      const sideA =
        Math.abs(a[axis] - line) < GRID_SNAP_DEGREES ? 0 : a[axis] - line;
      const sideB =
        Math.abs(b[axis] - line) < GRID_SNAP_DEGREES ? 0 : b[axis] - line;
      if (sideA <= 0) {
        before.push(a);
      }
      if (sideA >= 0) {
        after.push(a);
      }
      if (sideA * sideB < 0) {
        const crossing = gridCrossing(a, b, axis, line);
        before.push(crossing);
        after.push(crossing);
      }
    }
    pieces.push(before);
    rest = after;
    // coordinates far out of range, which parseGeoJson does not let through
    if (pieces.length > MAX_GEOJSON_LAYER_TRIANGLES) {
      throw tooManyTrianglesError();
    }
  }
  pieces.push(rest);
  return pieces;
}

function addTriangle(
  triangles: TFillTriangles,
  corners: number[][],
  featureIndex: number
) {
  if (triangles.count >= MAX_GEOJSON_LAYER_TRIANGLES) {
    throw tooManyTrianglesError();
  }
  if (triangles.count === triangles.featureIndex.length) {
    const grown = new Float64Array(2 * triangles.corners.length);
    grown.set(triangles.corners);
    triangles.corners = grown;
    const grownIndex = new Uint32Array(2 * triangles.featureIndex.length);
    grownIndex.set(triangles.featureIndex);
    triangles.featureIndex = grownIndex;
  }
  for (let i = 0; i < 3; i++) {
    triangles.corners[6 * triangles.count + 2 * i] = corners[i][0];
    triangles.corners[6 * triangles.count + 2 * i + 1] = corners[i][1];
  }
  triangles.featureIndex[triangles.count] = featureIndex;
  triangles.count += 1;
}

function addPolygonFill(
  triangles: TFillTriangles,
  planar: number[][][],
  featureIndex: number
) {
  const [contour, ...holes] = planar.map((ring) =>
    ring.map(([lon, lat]) => new THREE.Vector2(lon, lat))
  );
  // faces index into the concatenated [contour, ...holes] vertex list
  const vertices = planar.flat();
  for (const face of THREE.ShapeUtils.triangulateShape(contour, holes)) {
    const triangle = face.map((index) => vertices[index]);
    for (const strip of cutAlongGrid(triangle, GRID_LINES.MERIDIANS)) {
      for (const piece of cutAlongGrid(strip, GRID_LINES.PARALLELS)) {
        // convex, so a fan triangulates it
        for (let i = 1; i + 1 < piece.length; i++) {
          addTriangle(
            triangles,
            [piece[0], piece[i], piece[i + 1]],
            featureIndex
          );
        }
      }
    }
  }
}

function ringArea(ring: number[][]) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

// The fewest triangles the fill of a polygon can have: one less than Earcut
// makes of its vertices, and no fewer than its area holds, as no triangle is
// larger than half a grid cell. Costs next to nothing, so a layer far past
// the limit is refused before any of it is triangulated.
function minimumTriangles(planar: number[][][]) {
  let vertices = 0;
  let area = 2 * ringArea(planar[0]);
  for (const ring of planar) {
    vertices += ring.length;
    area -= ringArea(ring);
  }
  return Math.max(
    vertices - 2,
    area / (FILL_GRID_DEGREES * FILL_GRID_DEGREES * 0.5)
  );
}

function geojson2gpuPolygonFillGeometry(
  geojson: FeatureCollection,
  helper: ProjectionHelper,
  options?: TGeometryOptions
) {
  const polygons: { planar: number[][][]; featureIndex: number }[] = [];
  let minimum = 0;
  for (const [featureIndex, feature] of geojson.features.entries()) {
    for (const rings of featurePolygons(feature)) {
      const planar = planarFillRings(rings as number[][][]);
      if (!planar) {
        continue;
      }
      polygons.push({ planar, featureIndex });
      minimum += minimumTriangles(planar);
      if (minimum > MAX_GEOJSON_LAYER_TRIANGLES) {
        throw tooManyTrianglesError();
      }
    }
  }
  const capacity = Math.max(1024, Math.ceil(minimum));
  const triangles: TFillTriangles = {
    count: 0,
    corners: new Float64Array(6 * capacity),
    featureIndex: new Uint32Array(capacity),
  };
  for (const { planar, featureIndex } of polygons) {
    addPolygonFill(triangles, planar, featureIndex);
  }
  return fillGeometry(triangles, helper, options);
}

// Non-indexed triangle soup; every vertex also carries the other two corners
// of its triangle so the vertex shader can decide for the triangle as a whole
// whether it lies across the seam of a flat map (mirrors segmentOtherLatLon
// on the line builder). It is drawn as two instances: the triangles
// themselves, and the copies of those across the seam at the other edge of
// the map (see gpuProjectedPolygon.vert.glsl).
// eslint-disable-next-line max-lines-per-function
function fillGeometry(
  triangles: TFillTriangles,
  helper: ProjectionHelper,
  options?: TGeometryOptions
) {
  const radius = options?.radius ?? 1;
  const zOffset = options?.zOffset ?? 0;
  const vertexCount = 3 * triangles.count;
  const positions = new Float32Array(3 * vertexCount);
  const latLon = new Float32Array(2 * vertexCount);
  const triLatLonB = new Float32Array(2 * vertexCount);
  const triLatLonC = new Float32Array(2 * vertexCount);
  const featureIndex = new Uint32Array(vertexCount);
  // lat, lon of the corners of one triangle
  const corners = new Float64Array(6);
  for (let triangle = 0; triangle < triangles.count; triangle++) {
    for (let i = 0; i < 3; i++) {
      corners[2 * i] = triangles.corners[6 * triangle + 2 * i + 1];
      corners[2 * i + 1] = ProjectionHelper.normalizeLongitude(
        triangles.corners[6 * triangle + 2 * i]
      );
    }
    for (let i = 0; i < 3; i++) {
      const vertex = 3 * triangle + i;
      const b = (i + 1) % 3;
      const c = (i + 2) % 3;
      const [x, y, z] = helper.project(
        corners[2 * i],
        corners[2 * i + 1],
        radius
      );
      positions[3 * vertex] = x;
      positions[3 * vertex + 1] = y;
      positions[3 * vertex + 2] = helper.isFlat ? z + zOffset : z;
      latLon[2 * vertex] = corners[2 * i];
      latLon[2 * vertex + 1] = corners[2 * i + 1];
      triLatLonB[2 * vertex] = corners[2 * b];
      triLatLonB[2 * vertex + 1] = corners[2 * b + 1];
      triLatLonC[2 * vertex] = corners[2 * c];
      triLatLonC[2 * vertex + 1] = corners[2 * c + 1];
      featureIndex[vertex] = triangles.featureIndex[triangle];
    }
  }

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.instanceCount = 2;
  geometry.setAttribute(
    "seamCopy",
    new THREE.InstancedBufferAttribute(new Float32Array([0, 1]), 1)
  );
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("latLon", new THREE.BufferAttribute(latLon, 2));
  geometry.setAttribute("triLatLonB", new THREE.BufferAttribute(triLatLonB, 2));
  geometry.setAttribute("triLatLonC", new THREE.BufferAttribute(triLatLonC, 2));
  // choropleth input, refilled by applyFeatureValues; NaN renders as
  // the constant fill color
  geometry.setAttribute(
    "featureValue",
    new THREE.BufferAttribute(new Float32Array(vertexCount).fill(NaN), 1)
  );
  // vertex -> source-feature mapping, kept CPU-side so per-feature values can
  // be refilled (colorBy changes) without retriangulating
  geometry.userData.featureIndex = featureIndex;
  geometry.computeBoundingSphere();
  return geometry;
}

// Refill a per-vertex value attribute from per-feature values (in source
// feature order) using the vertex mapping recorded when the geometry was built.
function applyFeatureValues(
  geometry: THREE.BufferGeometry,
  values: ArrayLike<number>,
  attributeName = "featureValue"
) {
  const attribute = geometry.getAttribute(attributeName);
  const featureIndex = geometry.userData.featureIndex as Uint32Array;
  for (let i = 0; i < featureIndex.length; i++) {
    attribute.setX(i, values[featureIndex[i]] ?? NaN);
  }
  attribute.needsUpdate = true;
}

export { applyFeatureValues, geojson2gpuPolygonFillGeometry, planarFillRings };
