import { readFileSync } from "node:fs";

import type { FeatureCollection } from "geojson";
import type * as THREE from "three";
import { MathUtils } from "three";
import { afterEach, expect, it, vi } from "vitest";

import {
  geojson2gpuLineSegmentsGeometry,
  unwrapLongitude,
} from "@/lib/layers/geojson.ts";
import { geojsonToLines } from "@/lib/layers/geojsonGeometry.ts";
import { findGeoJsonFeatureAtPoint } from "@/lib/layers/geojsonPicking.ts";
import {
  applyFeatureValues,
  geojson2gpuPolygonFillGeometry,
  planarFillRings,
} from "@/lib/layers/geojsonPolygons.ts";
import {
  ProjectionHelper,
  PROJECTION_TYPES,
} from "@/lib/projection/projectionUtils.ts";

const helper = new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, {
  lat: 0,
  lon: 0,
});

type TLonLat = [number, number];

function polygonFeatureCollection(
  rings: number[][][],
  properties: Record<string, string> = { name: "a" }
): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties,
        geometry: { type: "Polygon", coordinates: rings },
      },
    ],
  };
}

// triangles as [lon, lat] corners, read back from the latLon attribute
function trianglesFromGeometry(geometry: THREE.BufferGeometry): TLonLat[][] {
  const latLon = geometry.getAttribute("latLon");
  const triangles: TLonLat[][] = [];
  for (let i = 0; i < latLon.count; i += 3) {
    const triangle: TLonLat[] = [];
    for (let corner = 0; corner < 3; corner++) {
      triangle.push([latLon.getY(i + corner), latLon.getX(i + corner)]);
    }
    triangles.push(triangle);
  }
  return triangles;
}

function signedArea([a, b, c]: TLonLat[]) {
  return ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
}

function ringSignedArea(ring: number[][]) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return sum / 2;
}

// wrap-aware: the attribute stores normalized longitudes, so the point and
// the corners are unwrapped against the first corner before the planar test
function pointInTriangle(target: TLonLat, triangle: TLonLat[]) {
  const reference = triangle[0][0];
  const unwrap = ([lon, lat]: TLonLat): TLonLat => [
    unwrapLongitude(lon, reference),
    lat,
  ];
  const point = unwrap(target);
  const [a, b, c] = triangle.map(unwrap);
  const sign = (p: TLonLat, q: TLonLat) =>
    (q[0] - p[0]) * (point[1] - p[1]) - (q[1] - p[1]) * (point[0] - p[0]);
  const d1 = sign(a, b);
  const d2 = sign(b, c);
  const d3 = sign(c, a);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

function pointInAnyTriangle(point: TLonLat, triangles: TLonLat[][]) {
  return triangles.some((triangle) => pointInTriangle(point, triangle));
}

// CPU mirror of the azimuthal triangle-hiding test in
// gpuProjectedPolygon.vert.glsl. The projection is the very one the shader
// implements (d3 at scale 1, so projected distances are radians); only the
// cutoff itself is restated here.
const azimuthalHelper = new ProjectionHelper(
  PROJECTION_TYPES.AZIMUTHAL_EQUIDISTANT,
  { lat: 0, lon: 0 }
);

function maxProjectedSpan(triangle: TLonLat[]) {
  let span = 0;
  for (let i = 0; i < 3; i++) {
    const [lonA, latA] = triangle[i];
    const [lonB, latB] = triangle[(i + 1) % 3];
    const [xA, yA] = azimuthalHelper.project(latA, lonA);
    const [xB, yB] = azimuthalHelper.project(latB, lonB);
    span = Math.max(span, Math.hypot(xA - xB, yA - yB));
  }
  return span;
}

function maxAngularSeparation(triangle: TLonLat[]) {
  let separation = 0;
  for (let i = 0; i < 3; i++) {
    const [lonA, latA] = triangle[i].map(MathUtils.degToRad);
    const [lonB, latB] = triangle[(i + 1) % 3].map(MathUtils.degToRad);
    const cosSeparation =
      Math.sin(latA) * Math.sin(latB) +
      Math.cos(latA) * Math.cos(latB) * Math.cos(lonA - lonB);
    separation = Math.max(separation, Math.acos(Math.min(1, cosSeparation)));
  }
  return separation;
}

const AZIMUTHAL_SPAN_SLACK = 1;

function isHiddenByAzimuthalSpan(triangle: TLonLat[]) {
  return (
    maxProjectedSpan(triangle) >
    maxAngularSeparation(triangle) + AZIMUTHAL_SPAN_SLACK
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("triangulates a small square into two triangles, preserving area and winding", () => {
  const ring = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0],
  ];
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([ring]),
    helper
  );

  const triangles = trianglesFromGeometry(geometry);
  expect(triangles).toHaveLength(2);
  expect(geometry.getAttribute("position").count).toBe(6);

  const signedSum = triangles.reduce((sum, tri) => sum + signedArea(tri), 0);
  const absoluteSum = triangles.reduce(
    (sum, tri) => sum + Math.abs(signedArea(tri)),
    0
  );
  // consistent winding, matching the input ring, with no overlap or gaps
  expect(absoluteSum).toBeCloseTo(1, 5);
  expect(signedSum).toBeCloseTo(ringSignedArea(ring), 5);
});

it("carves holes out of the fill", () => {
  const outer = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0],
  ];
  const hole = [
    [0.4, 0.4],
    [0.4, 0.6],
    [0.6, 0.6],
    [0.6, 0.4],
    [0.4, 0.4],
  ];
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([outer, hole]),
    helper
  );

  const triangles = trianglesFromGeometry(geometry);
  const absoluteSum = triangles.reduce(
    (sum, tri) => sum + Math.abs(signedArea(tri)),
    0
  );
  expect(absoluteSum).toBeCloseTo(0.96, 5);

  const holePoints: TLonLat[] = [
    [0.5, 0.5],
    [0.45, 0.45],
    [0.55, 0.55],
    [0.45, 0.55],
  ];
  for (const point of holePoints) {
    expect(pointInAnyTriangle(point, triangles)).toBe(false);
  }
  const fillPoints: TLonLat[] = [
    [0.2, 0.5],
    [0.9, 0.1],
    [0.5, 0.8],
  ];
  for (const point of fillPoints) {
    expect(pointInAnyTriangle(point, triangles)).toBe(true);
  }
});

it("triangulates every polygon of a MultiPolygon", () => {
  const geojson: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { name: "b" },
        geometry: {
          type: "MultiPolygon",
          coordinates: [
            [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
                [0, 0],
              ],
            ],
            [
              [
                [10, 10],
                [11, 10],
                [11, 11],
                [10, 11],
                [10, 10],
              ],
            ],
          ],
        },
      },
    ],
  };
  const geometry = geojson2gpuPolygonFillGeometry(geojson, helper);

  const triangles = trianglesFromGeometry(geometry);
  expect(triangles).toHaveLength(4);
  const absoluteSum = triangles.reduce(
    (sum, tri) => sum + Math.abs(signedArea(tri)),
    0
  );
  expect(absoluteSum).toBeCloseTo(2, 5);
});

it("cuts a 10 degree square into the 25 cells of the fill grid", () => {
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ]),
    helper
  );

  // Earcut's two triangles, cut along every second meridian and parallel:
  // 20 whole cells of two triangles and the 5 cells on the diagonal, which
  // hold a triangle of each
  const triangles = trianglesFromGeometry(geometry);
  expect(triangles).toHaveLength(50);
  for (const triangle of triangles) {
    const lons = triangle.map(([lon]) => lon);
    const lats = triangle.map(([, lat]) => lat);
    expect(Math.max(...lons) - Math.min(...lons)).toBeLessThanOrEqual(2);
    expect(Math.max(...lats) - Math.min(...lats)).toBeLessThanOrEqual(2);
    expect(Math.abs(signedArea(triangle))).toBeCloseTo(2, 6);
  }
});

it("handles unsplit polygons crossing the antimeridian without crashing", () => {
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([
      [
        [179, -1],
        [-179, -1],
        [-179, 1],
        [179, 1],
        [179, -1],
      ],
    ]),
    helper
  );

  // cut along the antimeridian and the equator, both lines of the fill grid
  const triangles = trianglesFromGeometry(geometry);
  expect(triangles).toHaveLength(8);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    expect(Number.isFinite(position.getX(i))).toBe(true);
    expect(Number.isFinite(position.getY(i))).toBe(true);
    expect(Number.isFinite(position.getZ(i))).toBe(true);
  }
});

it("routes non-polygon geometries to the line path", () => {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const geojson: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: [
            [0, 0],
            [1, 1],
          ],
        },
      },
      ...polygonFeatureCollection([
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0, 0],
        ],
      ]).features,
    ],
  };

  // the fill only picks up the polygon
  const fillGeometry = geojson2gpuPolygonFillGeometry(geojson, helper);
  expect(fillGeometry.getAttribute("position").count).toBe(6);

  // the line pass strokes the polygon rings and keeps the LineString
  const outlines = geojsonToLines(geojson);
  expect(outlines.features[0].geometry.coordinates).toHaveLength(1);
  expect(outlines.features[1].geometry.coordinates).toHaveLength(1);
  const lineGeometry = geojson2gpuLineSegmentsGeometry(outlines, helper);
  expect(lineGeometry.getAttribute("position").count).toBeGreaterThan(0);
  expect(errorSpy).not.toHaveBeenCalled();
});

function poleRing(lat: number): number[][] {
  // a ring circling a pole at constant latitude, lons 0..350 step 10, closed
  const ring: number[][] = [];
  for (let lon = 0; lon <= 350; lon += 10) {
    ring.push([lon, lat]);
  }
  ring.push([0, lat]);
  return ring;
}

it.each([
  ["south", -70, -90],
  ["north", 70, 90],
])("fills a ring enclosing the %s pole", (_, lat, pole) => {
  const geojson = polygonFeatureCollection([poleRing(lat)]);
  const geometry = geojson2gpuPolygonFillGeometry(geojson, helper);
  const triangles = trianglesFromGeometry(geometry);
  expect(triangles.length).toBeGreaterThan(0);

  // the fill reaches the pole through the synthetic polar edge; the ring
  // itself stays the rim
  const latLon = geometry.getAttribute("latLon");
  let polarVertices = 0;
  for (let i = 0; i < latLon.count; i++) {
    const vertexLat = latLon.getX(i);
    expect(pole > 0 ? vertexLat >= lat : vertexLat <= lat).toBe(true);
    if (vertexLat === pole) {
      polarVertices++;
    }
  }
  expect(polarVertices).toBeGreaterThan(0);
  expect(pointInAnyTriangle([0, pole], triangles)).toBe(true);
  expect(pointInAnyTriangle([123, (lat + pole) / 2], triangles)).toBe(true);
  expect(pointInAnyTriangle([-100, (lat + pole) / 2], triangles)).toBe(true);
  expect(pointInAnyTriangle([45, lat - pole / 9], triangles)).toBe(false);

  // cap slivers are cut along meridians so every triangle stays local enough
  // for the shader's seam and antipode tests
  for (const [a, b, c] of triangles) {
    const lons = [a, b, c].map(([lon]) => unwrapLongitude(lon, a[0]));
    expect(Math.max(...lons) - Math.min(...lons)).toBeLessThanOrEqual(90);
  }

  // the outline strokes the original ring only: no synthetic polar edge
  const outline = geojsonToLines(geojson).features[0].geometry;
  expect(outline.type).toBe("MultiLineString");
  const outlineLats = (outline as { coordinates: number[][][] }).coordinates
    .flat()
    .map(([, ringLat]) => ringLat);
  expect(outlineLats.every((ringLat) => ringLat === lat)).toBe(true);
});

it("projects the synthetic polar edge onto the pole in an azimuthal view", () => {
  const polar = new ProjectionHelper(PROJECTION_TYPES.AZIMUTHAL_EQUIDISTANT, {
    lat: -90,
    lon: 0,
  });
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([poleRing(-70)]),
    polar
  );
  const latLon = geometry.getAttribute("latLon");
  const [poleX, poleY] = polar.project(-90, 0);
  let polarVertices = 0;
  for (let i = 0; i < latLon.count; i++) {
    if (latLon.getX(i) !== -90) {
      continue;
    }
    polarVertices++;
    const [x, y] = polar.project(latLon.getX(i), latLon.getY(i));
    expect(x).toBeCloseTo(poleX, 6);
    expect(y).toBeCloseTo(poleY, 6);
  }
  expect(polarVertices).toBeGreaterThan(0);
});

it("keeps holes inside a polar ring and skips an inner ring around the pole", () => {
  const hole = [
    [100, -80],
    [110, -80],
    [110, -75],
    [100, -75],
    [100, -80],
  ];
  const withHole = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([poleRing(-70), hole]),
    helper
  );
  const triangles = trianglesFromGeometry(withHole);
  expect(pointInAnyTriangle([105, -77.5], triangles)).toBe(false);
  expect(pointInAnyTriangle([105, -72], triangles)).toBe(true);

  // annulus: the inner ring is not carved, the fill still covers the pole
  const annulus = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([poleRing(-70), poleRing(-85)]),
    helper
  );
  expect(pointInAnyTriangle([0, -90], trianglesFromGeometry(annulus))).toBe(
    true
  );
});

it("leaves points to the point path", () => {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const geojson: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: [0, 0] },
      },
    ],
  };

  const fillGeometry = geojson2gpuPolygonFillGeometry(geojson, helper);
  expect(fillGeometry.getAttribute("position").count).toBe(0);

  const lineGeometry = geojson2gpuLineSegmentsGeometry(
    geojsonToLines(geojson),
    helper
  );
  expect(lineGeometry.getAttribute("position").count).toBe(0);
  expect(errorSpy).not.toHaveBeenCalled();
});

it("maps feature values onto vertices without retriangulating", () => {
  const square = (offset: number): number[][] => [
    [offset, 0],
    [offset + 1, 0],
    [offset + 1, 1],
    [offset, 1],
    [offset, 0],
  ];
  const geojson: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { count: 7 },
        geometry: { type: "Polygon", coordinates: [square(0)] },
      },
      {
        type: "Feature",
        properties: { count: 42 },
        geometry: {
          type: "MultiPolygon",
          coordinates: [[square(10)], [square(20)]],
        },
      },
    ],
  };
  const geometry = geojson2gpuPolygonFillGeometry(geojson, helper);
  const featureValue = geometry.getAttribute("featureValue");
  const position = geometry.getAttribute("position");

  // starts as NaN (renders as the constant fill color)
  expect(featureValue.count).toBe(position.count);
  for (let i = 0; i < featureValue.count; i++) {
    expect(featureValue.getX(i)).toBeNaN();
  }

  applyFeatureValues(geometry, [7, 42]);
  // vertices 0..5 belong to the first feature, the rest (both polygons of
  // the MultiPolygon) to the second
  for (let i = 0; i < featureValue.count; i++) {
    expect(featureValue.getX(i)).toBe(i < 6 ? 7 : 42);
  }
  // value updates never rebuild the triangulation
  expect(geometry.getAttribute("position")).toBe(position);
  expect(geometry.getAttribute("featureValue")).toBe(featureValue);

  // a property missing on the first feature -> NaN fallback
  applyFeatureValues(geometry, [NaN, 3]);
  expect(featureValue.getX(0)).toBeNaN();
  expect(featureValue.getX(featureValue.count - 1)).toBe(3);
});

it("keeps every triangle of a 100 degree wide fill in azimuthal equidistant", () => {
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([
      [
        [-50, -20],
        [50, -20],
        [50, 20],
        [-50, 20],
        [-50, -20],
      ],
    ]),
    helper
  );

  const triangles = trianglesFromGeometry(geometry);
  expect(triangles.length).toBeGreaterThan(0);
  expect(triangles.filter(isHiddenByAzimuthalSpan)).toHaveLength(0);
});

it("still hides wraparound triangles straddling the azimuthal antipode", () => {
  // a small box around (0, 180), the antipode of the projection center: the
  // corners are close together on the sphere but project to opposite rims
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([
      [
        [172, -8],
        [188, -8],
        [188, 8],
        [172, 8],
        [172, -8],
      ],
    ]),
    helper
  );

  const triangles = trianglesFromGeometry(geometry);
  const wraparound = triangles.filter(
    (triangle) =>
      maxAngularSeparation(triangle) < MathUtils.degToRad(20) &&
      maxProjectedSpan(triangle) > 2
  );
  expect(wraparound.length).toBeGreaterThan(0);
  for (const triangle of wraparound) {
    expect(isHiddenByAzimuthalSpan(triangle)).toBe(true);
  }
});

// A simplified copy of a real Antarctic drainage-basin collection: one basin
// encloses the South Pole, its neighbour wraps almost a full turn around it
// without enclosing it, the rest cross the antimeridian or are ordinary.
const basins: FeatureCollection = JSON.parse(
  readFileSync(
    new URL(
      "../../../fixtures/antarctic_basins_simplified.geojson",
      import.meta.url
    ),
    "utf8"
  )
);

function shoelace(ring: number[][]) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

// CPU mirror of rotateCoords in projectionShaderFunctions.glsl
function rotatedLongitude(
  lat: number,
  lon: number,
  centerLon: number,
  centerLat: number
) {
  const latRad = MathUtils.degToRad(lat);
  const lonRad = MathUtils.degToRad(lon - centerLon);
  const centerLatRad = MathUtils.degToRad(centerLat);
  const y = Math.cos(latRad) * Math.sin(lonRad);
  const x =
    Math.sin(latRad) * Math.sin(centerLatRad) +
    Math.cos(latRad) * Math.cos(lonRad) * Math.cos(centerLatRad);
  return MathUtils.radToDeg(Math.atan2(y, x));
}

const basinGeometry = geojson2gpuPolygonFillGeometry(basins, helper, {
  radius: 1.001,
});
const basinTriangles = trianglesFromGeometry(basinGeometry);

it("subdivides the basins into short-edged triangles with consistent corners", () => {
  expect(basinTriangles.length).toBeGreaterThan(0);

  // (i) every edge is short on the sphere (float32 storage adds a hair)
  for (const triangle of basinTriangles) {
    expect(maxAngularSeparation(triangle)).toBeLessThanOrEqual(
      // the diagonal of a cell of the 2 degree fill grid
      MathUtils.degToRad(2 * Math.SQRT2) + 1e-5
    );
  }

  // (ii) every vertex carries the other two corners of its own triangle
  const latLon = basinGeometry.getAttribute("latLon");
  const cornerB = basinGeometry.getAttribute("triLatLonB");
  const cornerC = basinGeometry.getAttribute("triLatLonC");
  for (let i = 0; i < latLon.count; i++) {
    const base = i - (i % 3);
    const b = base + ((i + 1) % 3);
    const c = base + ((i + 2) % 3);
    expect([cornerB.getX(i), cornerB.getY(i)]).toEqual([
      latLon.getX(b),
      latLon.getY(b),
    ]);
    expect([cornerC.getX(i), cornerC.getY(i)]).toEqual([
      latLon.getX(c),
      latLon.getY(c),
    ]);
  }
});

// What gpuProjectedPolygon.vert.glsl and .frag.glsl draw of a triangle on a
// flat map with a seam, in the 32-bit arithmetic of a GPU: the area, in
// square degrees of the map centred on `centerLon` on the equator, of the
// triangle and of its copy at the other edge, each cut off at the edges.
const f32 = Math.fround;
const DEG_TO_RAD_F32 = f32(0.017453292519943295);
const RAD_TO_DEG_F32 = f32(57.29577951308232);

// rotateCorner, for a centre on the equator. Without its clamp the cosine of
// a latitude of 90 is -4.4e-8 here, and the longitude is half a turn off.
function rotatedLonF32(lat: number, lon: number, centerLon: number) {
  const clamped = Math.max(-89.9999, Math.min(89.9999, lat));
  const latRad = f32(f32(clamped) * DEG_TO_RAD_F32);
  const lonRad = f32(f32(f32(lon) - f32(centerLon)) * DEG_TO_RAD_F32);
  const cosLat = f32(Math.cos(latRad));
  const y = f32(cosLat * f32(Math.sin(lonRad)));
  // sin(lat) * sin(0) + cos(lat) * cos(lon) * cos(0)
  const x = f32(
    f32(Math.sin(latRad)) * 0 + f32(cosLat * f32(Math.cos(lonRad)))
  );
  return f32(f32(Math.atan2(y, x)) * RAD_TO_DEG_F32);
}

// area of a lon/lat polygon between the meridians -180 and 180
function areaOnMap(polygon: number[][]) {
  let clipped = polygon;
  for (const [edge, side] of [
    [-180, 1],
    [180, -1],
  ]) {
    const kept: number[][] = [];
    for (let i = 0; i < clipped.length; i++) {
      const a = clipped[i];
      const b = clipped[(i + 1) % clipped.length];
      const insideA = (a[0] - edge) * side >= 0;
      if (insideA) {
        kept.push(a);
      }
      if (insideA !== (b[0] - edge) * side >= 0) {
        const t = (edge - a[0]) / (b[0] - a[0]);
        kept.push([edge, a[1] + t * (b[1] - a[1])]);
      }
    }
    clipped = kept;
  }
  let sum = 0;
  for (let i = 0; i < clipped.length; i++) {
    const [x1, y1] = clipped[i];
    const [x2, y2] = clipped[(i + 1) % clipped.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function areaDrawnOnFlatMap(triangle: TLonLat[], centerLon: number) {
  const lons = triangle.map(([lon, lat]) => rotatedLonF32(lat, lon, centerLon));
  const crossesSeam = Math.max(...lons) - Math.min(...lons) > 180;
  const drawn = (shift: number) =>
    areaOnMap(
      triangle.map(([, lat], i) => [
        f32(lons[i] + (crossesSeam && lons[i] < 0 ? 360 : 0) + shift),
        lat,
      ])
    );
  return drawn(0) + (crossesSeam ? drawn(-360) : 0);
}

const box = (west: number, east: number, south: number, north: number) =>
  polygonFeatureCollection([
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ]);

// Hiding the triangles across the seam lost up to 2 degrees of longitude at
// the map's edge: 10 % of the first box on the default map, and 5 to 19 % of
// the others once 32-bit rounding turned corners at a pole or on the
// antimeridian to the wrong edge.
it.each([
  ["a box across the antimeridian", box(170, 190, -20, 20)],
  ["a box ending at the antimeridian", box(-180, -170, -20, 20)],
  ["a box up to the pole", box(10, 30, 80, 90)],
  ["a ring around the pole", polygonFeatureCollection([poleRing(-70)])],
  ["the basins", basins],
])("draws all of %s on a flat map, wherever its seam is", (_, collection) => {
  const triangles = trianglesFromGeometry(
    geojson2gpuPolygonFillGeometry(collection, helper)
  );
  for (const centerLon of [0, 30, 17.3, -123.456, 180, 9.999999]) {
    let area = 0;
    let drawn = 0;
    for (const triangle of triangles) {
      const lons = triangle.map(([lon]) =>
        unwrapLongitude(lon, triangle[0][0])
      );
      area += Math.abs(
        signedArea(triangle.map(([, lat], i) => [lons[i], lat]))
      );
      drawn += areaDrawnOnFlatMap(triangle, centerLon);
    }
    // 32-bit longitudes are good to about 1e-5 degrees
    expect(Math.abs(drawn / area - 1), `centre ${centerLon}`).toBeLessThan(
      1e-5
    );
  }
});

it("partitions each basin exactly: no overlaps, no gaps", () => {
  // (iii) planar lon/lat area, the space the triangulation and subdivision
  // work in (so a partition there is a partition on the sphere), summed over
  // the triangles equals the polygons' area -- including the pole-enclosing
  // basin, whose reference is its pole-augmented contour
  let polygonArea = 0;
  for (const feature of basins.features) {
    const rings = planarFillRings(
      (feature.geometry as { coordinates: number[][][] }).coordinates
    );
    expect(rings).not.toBeNull();
    const [contour, ...holes] = rings!;
    polygonArea += Math.abs(shoelace(contour));
    for (const hole of holes) {
      polygonArea -= Math.abs(shoelace(hole));
    }
  }
  let triangleArea = 0;
  for (const triangle of basinTriangles) {
    const reference = triangle[0][0];
    triangleArea += Math.abs(
      shoelace(
        triangle.map(([lon, lat]) => [unwrapLongitude(lon, reference), lat])
      )
    );
  }
  expect(triangleArea / polygonArea).toBeCloseTo(1, 3);
});

it("hides no basin triangle in an azimuthal view centred on the pole", () => {
  // (iv) CPU mirror of the vertex shader: neither the seam test (rotated
  // longitude gap) nor the antipode span test discards anything
  const center = { lat: -90, lon: 0 };
  const polar = new ProjectionHelper(
    PROJECTION_TYPES.AZIMUTHAL_EQUIDISTANT,
    center
  );
  let hidden = 0;
  for (const triangle of basinTriangles) {
    const rotated = triangle.map(([lon, lat]) =>
      rotatedLongitude(lat, lon, center.lon, center.lat)
    );
    const gap = Math.max(
      Math.abs(rotated[0] - rotated[1]),
      Math.abs(rotated[0] - rotated[2]),
      Math.abs(rotated[1] - rotated[2])
    );
    const projected = triangle.map(([lon, lat]) => polar.project(lat, lon));
    let span = 0;
    for (let i = 0; i < 3; i++) {
      const [xA, yA] = projected[i];
      const [xB, yB] = projected[(i + 1) % 3];
      span = Math.max(span, Math.hypot(xA - xB, yA - yB));
    }
    if (
      gap > 180 ||
      span > maxAngularSeparation(triangle) + AZIMUTHAL_SPAN_SLACK
    ) {
      hidden++;
    }
  }
  expect(hidden).toBe(0);
});

it("keeps basin triangles from sagging below the globe surface", () => {
  // (v) a flat triangle sags below the sphere by less than the 1e-3 R the
  // fill floats above the surface in globe mode
  let maxSag = 0;
  for (const triangle of basinTriangles) {
    const corners = triangle.map(([lon, lat]) => helper.project(lat, lon, 1));
    const centroid = [0, 1, 2].map(
      (axis) => (corners[0][axis] + corners[1][axis] + corners[2][axis]) / 3
    );
    maxSag = Math.max(maxSag, 1 - Math.hypot(...centroid));
  }
  expect(maxSag).toBeLessThan(1e-3);
});

function triangleCount(geometry: THREE.BufferGeometry) {
  return geometry.getAttribute("position").count / 3;
}

it("fills a thin strip with a triangle count linear in its length", () => {
  // 1 x 160 degrees; splitting every triangle into four made 326 506 of it
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([
      [
        [0, -80],
        [1, -80],
        [1, 80],
        [0, 80],
        [0, -80],
      ],
    ]),
    helper
  );
  expect(triangleCount(geometry)).toBeLessThan(1000);
  expect(
    trianglesFromGeometry(geometry).reduce(
      (sum, triangle) => sum + Math.abs(signedArea(triangle)),
      0
    )
  ).toBeCloseTo(160, 3);
});

// The fill has no T-junctions when every triangle edge is either shared with
// exactly one other triangle or lies on the outline.
it.each([
  { west: -60, east: 60, south: -30, north: 30 },
  { west: 80, east: 81, south: -80, north: 80 },
  { west: 3, east: 47, south: 50, north: 88 },
])("splits shared edges alike on both sides ($west..$east)", (box) => {
  const { west, east, south, north } = box;
  const geometry = geojson2gpuPolygonFillGeometry(
    polygonFeatureCollection([
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ]),
    helper
  );
  const edgeUses = new Map<string, { count: number; edge: TLonLat[] }>();
  for (const triangle of trianglesFromGeometry(geometry)) {
    for (let i = 0; i < 3; i++) {
      const edge = [triangle[i], triangle[(i + 1) % 3]];
      const key = edge
        .map(String)
        .sort((a, b) => a.localeCompare(b))
        .join("|");
      const use = edgeUses.get(key) ?? { count: 0, edge };
      use.count += 1;
      edgeUses.set(key, use);
    }
  }
  const onOutline = ([[lonA, latA], [lonB, latB]]: TLonLat[]) =>
    (lonA === lonB && (lonA === west || lonA === east)) ||
    (latA === latB && (latA === south || latA === north));
  expect(edgeUses.size).toBeGreaterThan(100);
  for (const { count, edge } of edgeUses.values()) {
    expect(count, `edge ${edge.join(" - ")}`).toBe(onOutline(edge) ? 1 : 2);
  }
});

it("survives coordinates no parser would let through", () => {
  // latitudes far out of range ran away (1.67 million triangles for 800, no
  // end for 3000); huge longitudes must not either
  for (const ring of [
    [
      [0, 0],
      [1, 0],
      [0, 800],
      [0, 0],
    ],
    [
      [0, 0],
      [1, 0],
      [0, 3000],
      [0, 0],
    ],
    [
      [1e300, 0],
      [1e21, 10],
      [-1e18, 20],
      [1e300, 0],
    ],
    [
      [0, 0],
      [1, 0],
      [0, 1e300],
      [0, 0],
    ],
  ]) {
    let count = 0;
    try {
      count = triangleCount(
        geojson2gpuPolygonFillGeometry(polygonFeatureCollection([ring]), helper)
      );
    } catch (error) {
      expect(String(error)).toContain("triangles");
    }
    expect(count).toBeLessThan(10000);
  }
});

it("refuses a layer whose fill passes the triangle limit", () => {
  const square = [
    [-85, -85],
    [85, -85],
    [85, 85],
    [-85, 85],
    [-85, -85],
  ];
  const collection: FeatureCollection = {
    type: "FeatureCollection",
    features: Array.from({ length: 200 }, () => ({
      type: "Feature",
      properties: {},
      geometry: { type: "Polygon", coordinates: [square] },
    })),
  };
  expect(() => geojson2gpuPolygonFillGeometry(collection, helper)).toThrow(
    /more than [\d,]+ triangles/
  );
});

// Coverage as drawn: the triangulation is planar in lon/lat, but the GPU
// draws each triangle flat between its projected corners. `embed` is that
// projection; a triangle covers a point when the point's image lies in the
// triangle's (on the globe: seen from the centre).
type TEmbedding = {
  name: string;
  embed: (lonLat: TLonLat) => number[];
  covers: (point: number[], corners: number[][]) => boolean;
};

// the plane the triangulation works in, which an equirectangular map shows
const LON_LAT_PLANE: TEmbedding = {
  name: "lon/lat plane",
  embed: (lonLat) => lonLat,
  covers: (point, corners) =>
    signedArea(corners as TLonLat[]) !== 0 &&
    pointInTriangle(point as TLonLat, corners as TLonLat[]),
};

function unitVector([lon, lat]: TLonLat) {
  const lonRad = MathUtils.degToRad(lon);
  const latRad = MathUtils.degToRad(lat);
  return [
    Math.cos(latRad) * Math.cos(lonRad),
    Math.cos(latRad) * Math.sin(lonRad),
    Math.sin(latRad),
  ];
}

function determinant(a: number[], b: number[], c: number[]) {
  return (
    a[0] * (b[1] * c[2] - b[2] * c[1]) -
    a[1] * (b[0] * c[2] - b[2] * c[0]) +
    a[2] * (b[0] * c[1] - b[1] * c[0])
  );
}

function sameSide(d1: number, d2: number, d3: number) {
  const epsilon = 1e-15;
  const degenerate =
    Math.abs(d1) < epsilon && Math.abs(d2) < epsilon && Math.abs(d3) < epsilon;
  return (
    !degenerate &&
    ((d1 >= -epsilon && d2 >= -epsilon && d3 >= -epsilon) ||
      (d1 <= epsilon && d2 <= epsilon && d3 <= epsilon))
  );
}

const GLOBE: TEmbedding = {
  name: "globe",
  embed: unitVector,
  covers: (p, [a, b, c]) =>
    p[0] * (a[0] + b[0] + c[0]) +
      p[1] * (a[1] + b[1] + c[1]) +
      p[2] * (a[2] + b[2] + c[2]) >
      0 &&
    sameSide(determinant(p, a, b), determinant(p, b, c), determinant(p, c, a)),
};

function flatEmbedding(pole: number): TEmbedding {
  const flat = new ProjectionHelper(PROJECTION_TYPES.AZIMUTHAL_EQUIDISTANT, {
    lat: pole,
    lon: 0,
  });
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  return {
    name: "azimuthal equidistant",
    embed: ([lon, lat]) => flat.project(lat, lon),
    covers: (p, [a, b, c]) =>
      sameSide(cross(a, b, p), cross(b, c, p), cross(c, a, p)),
  };
}

// the point `degrees` away from [lon, lat] towards east (bearing 90) etc.
function offsetPoint([lon, lat]: TLonLat, degrees: number, bearing: number) {
  const [x, y, z] = unitVector([lon, lat]);
  // any tangent pair will do: the offsets only probe the neighbourhood
  const reference = Math.abs(z) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const east = [
    reference[1] * z - reference[2] * y,
    reference[2] * x - reference[0] * z,
    reference[0] * y - reference[1] * x,
  ];
  const eastLength = Math.hypot(...east);
  const north = [
    y * east[2] - z * east[1],
    z * east[0] - x * east[2],
    x * east[1] - y * east[0],
  ];
  const angle = MathUtils.degToRad(degrees);
  const moved = [0, 1, 2].map(
    (i) =>
      Math.cos(angle) * [x, y, z][i] +
      Math.sin(angle) *
        ((Math.sin(bearing) * east[i]) / eastLength +
          (Math.cos(bearing) * north[i]) / eastLength)
  );
  return [
    MathUtils.radToDeg(Math.atan2(moved[1], moved[0])),
    MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, moved[2])))),
  ] as TLonLat;
}

// How far the drawn outline may stray from the lon/lat one the picker uses.
const COVERAGE_BAND_DEGREES = 0.1;

/**
 * Samples a cap of 20 degrees around a pole and counts the points where
 * "inside a polygon" (by the picker) and "under a drawn triangle" disagree,
 * leaving out a narrow band along the outlines.
 */
function coverageMismatches(
  collection: FeatureCollection,
  pole: number,
  embedding: TEmbedding
) {
  // no triangle is taller than the 2 degree fill grid, so only those of the
  // sample's latitude can cover it
  const triangles = trianglesFromGeometry(
    geojson2gpuPolygonFillGeometry(collection, helper)
  ).map((triangle) => ({
    south: Math.min(triangle[0][1], triangle[1][1], triangle[2][1]) - 0.5,
    north: Math.max(triangle[0][1], triangle[1][1], triangle[2][1]) + 0.5,
    corners: triangle.map(embedding.embed),
  }));
  const inside = ([lon, lat]: TLonLat) =>
    findGeoJsonFeatureAtPoint(collection, lat, lon) !== null;
  let mismatches = 0;
  let sampled = 0;
  for (let distance = 0.13; distance < 20; distance += 0.37) {
    // off the meridians of the fill grid, where many triangles meet
    for (let lon = -179.37; lon < 180; lon += 3.1) {
      const sample: TLonLat = [lon, pole - Math.sign(pole) * distance];
      const expected = inside(sample);
      const nearOutline = [0, 1, 2, 3, 4, 5, 6, 7].some(
        (step) =>
          inside(
            offsetPoint(sample, COVERAGE_BAND_DEGREES, (step * Math.PI) / 4)
          ) !== expected
      );
      if (nearOutline) {
        continue;
      }
      sampled += 1;
      const point = embedding.embed(sample);
      // a sample on a shared edge is covered by both triangles, more than
      // that only at shared corners; overlapping fills cover it many times
      const covering = triangles.filter(
        ({ south, north, corners }) =>
          sample[1] >= south &&
          sample[1] <= north &&
          embedding.covers(point, corners)
      ).length;
      mismatches += covering > 0 === expected && covering <= 2 ? 0 : 1;
    }
  }
  return { mismatches, sampled };
}

const COVERAGE_CASES: [string, FeatureCollection, number][] = [
  ["the basins", basins, -90],
  ["a ring around the pole", polygonFeatureCollection([poleRing(-72)]), -90],
  [
    "a coarse ring close around the pole",
    polygonFeatureCollection([
      [
        [20, 86],
        [110, 87],
        [200, 86],
        [290, 87],
        [20, 86],
      ],
    ]),
    90,
  ],
  [
    "a polar ring with a hole beside the pole",
    polygonFeatureCollection([
      poleRing(-75),
      [
        [30, -89],
        [150, -88],
        [100, -84],
        [40, -85],
        [30, -89],
      ],
    ]),
    -90,
  ],
  [
    "a polar ring with a hole across its first meridian",
    polygonFeatureCollection([
      poleRing(-60),
      [
        [-15, -75],
        [20, -75],
        [20, -65],
        [5, -65],
        [5, -70],
        [-5, -70],
        [-5, -65],
        [-15, -65],
        [-15, -75],
      ],
    ]),
    -90,
  ],
  [
    // no meridian from the ring to the pole is free of holes
    "a polar ring with holes at every longitude",
    polygonFeatureCollection([
      poleRing(-60),
      ...[-40, 50, 140, 230].map((west, index) => {
        const south = -84 + 5 * index;
        return [
          [west, south],
          [west + 100, south],
          [west + 100, south + 3],
          [west, south + 3],
          [west, south],
        ];
      }),
    ]),
    -90,
  ],
  [
    "edges spanning more than 20 degrees of longitude beyond 85 degrees",
    polygonFeatureCollection([
      [
        [107.1, 87.239],
        [130.273, 87.744],
        [165, 88.5],
        [170, 80],
        [100, 78],
        [107.1, 87.239],
      ],
    ]),
    90,
  ],
];

it.each(COVERAGE_CASES)(
  "draws %s where the picker finds them, on the globe and on flat maps",
  (name, collection, pole) => {
    const embeddings = [LON_LAT_PLANE, GLOBE, flatEmbedding(pole)];
    const results = embeddings.map((embedding) => ({
      embedding: embedding.name,
      ...coverageMismatches(collection, pole, embedding),
    }));
    for (const { embedding, mismatches, sampled } of results) {
      expect(sampled).toBeGreaterThan(2000);
      expect(mismatches, `${name}, ${embedding}`).toBe(0);
    }
  },
  60000
);
