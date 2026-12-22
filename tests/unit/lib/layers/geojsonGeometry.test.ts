import type { Feature, FeatureCollection, Geometry } from "geojson";
import { expect, it } from "vitest";

import {
  geojson2gpuLineSegmentsGeometry,
  unwrapLongitude,
} from "@/lib/layers/geojson.ts";
import {
  featureLines,
  featurePoints,
  featurePolygons,
  geojsonGeometryKinds,
  geojsonToLines,
} from "@/lib/layers/geojsonGeometry.ts";
import { geojson2gpuPointGeometry } from "@/lib/layers/geojsonPoints.ts";
import {
  applyFeatureValues,
  geojson2gpuPolygonFillGeometry,
} from "@/lib/layers/geojsonPolygons.ts";
import {
  ProjectionHelper,
  PROJECTION_TYPES,
} from "@/lib/projection/projectionUtils.ts";

it("preserves the direction of GeoJSON edges spanning half a turn", () => {
  expect(unwrapLongitude(-170, 10)).toBe(-170);
  expect(unwrapLongitude(190, 10)).toBe(190);
  expect(unwrapLongitude(-530, 10)).toBe(-170);
  expect(unwrapLongitude(550, 10)).toBe(190);
});

const helper = new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, {
  lat: 0,
  lon: 0,
});

const ring = (west: number) => [
  [west, 0],
  [west + 1, 0],
  [west + 1, 1],
  [west, 1],
  [west, 0],
];

function feature(geometry: Geometry): Feature {
  return { type: "Feature", properties: {}, geometry };
}

// every geometry type of RFC 7946, with [polygons, lines, points] it holds
const GEOMETRIES: [Geometry, number, number, number][] = [
  [{ type: "Point", coordinates: [1, 2] }, 0, 0, 1],
  [
    {
      type: "MultiPoint",
      coordinates: [
        [1, 2],
        [3, 4],
      ],
    },
    0,
    0,
    2,
  ],
  [
    {
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 1],
      ],
    },
    0,
    1,
    0,
  ],
  [
    {
      type: "MultiLineString",
      coordinates: [
        [
          [0, 0],
          [1, 1],
        ],
        [
          [2, 2],
          [3, 3],
        ],
      ],
    },
    0,
    2,
    0,
  ],
  [{ type: "Polygon", coordinates: [ring(0)] }, 1, 0, 0],
  [{ type: "MultiPolygon", coordinates: [[ring(0)], [ring(5)]] }, 2, 0, 0],
  [
    {
      type: "GeometryCollection",
      geometries: [
        { type: "Point", coordinates: [1, 2] },
        {
          type: "LineString",
          coordinates: [
            [0, 0],
            [1, 1],
          ],
        },
        {
          type: "GeometryCollection",
          geometries: [{ type: "Polygon", coordinates: [ring(0)] }],
        },
      ],
    },
    1,
    1,
    1,
  ],
];

it.each(GEOMETRIES)(
  "splits %j into its polygons, lines and points",
  (geometry, polygons, lines, points) => {
    const item = feature(geometry);
    expect(featurePolygons(item)).toHaveLength(polygons);
    expect(featureLines(item)).toHaveLength(lines);
    expect(featurePoints(item)).toHaveLength(points);

    // each part reaches the geometry of its renderer and no other
    const collection: FeatureCollection = {
      type: "FeatureCollection",
      features: [item],
    };
    expect(geojsonGeometryKinds(collection)).toEqual({
      polygons: polygons > 0,
      lines: lines > 0,
      points: points > 0,
    });
    const count = (geometry: {
      getAttribute(name: string): { count: number };
    }) => geometry.getAttribute("position").count;
    expect(count(geojson2gpuPolygonFillGeometry(collection, helper)) > 0).toBe(
      polygons > 0
    );
    expect(
      count(
        geojson2gpuLineSegmentsGeometry(geojsonToLines(collection), helper)
      ) > 0
    ).toBe(lines + polygons > 0);
    expect(count(geojson2gpuPointGeometry(collection, helper))).toBe(points);
  }
);

it("strokes lines and polygon rings, holes included", () => {
  const lines = geojsonToLines({
    type: "FeatureCollection",
    features: [
      feature({ type: "Polygon", coordinates: [ring(0), ring(0.25)] }),
      feature({ type: "Point", coordinates: [0, 0] }),
    ],
  });
  expect(
    lines.features.map((item) => item.geometry.coordinates.length)
  ).toEqual([2, 0]);
});

it("builds points with normalised longitudes and per-feature values", () => {
  const geometry = geojson2gpuPointGeometry(
    {
      type: "FeatureCollection",
      features: [
        feature({ type: "Point", coordinates: [190, 10] }),
        feature({
          type: "MultiPoint",
          coordinates: [
            [0, 90],
            [NaN, 0],
            [-180, -90],
          ],
        }),
      ],
    },
    helper
  );
  const latLon = geometry.getAttribute("latLon");
  // the point without a position is skipped
  expect(latLon.count).toBe(3);
  expect([latLon.getX(0), latLon.getY(0)]).toEqual([10, -170]);
  expect(latLon.getX(1)).toBe(90);
  expect(latLon.getX(2)).toBe(-90);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    expect(Number.isFinite(position.getX(i))).toBe(true);
    expect(Number.isFinite(position.getY(i))).toBe(true);
    expect(Number.isFinite(position.getZ(i))).toBe(true);
  }

  // without a value a point is drawn in the fill colour
  const value = geometry.getAttribute("data_value");
  expect(value.getX(0)).toBeNaN();
  applyFeatureValues(geometry, [7, 42], "data_value");
  expect([value.getX(0), value.getX(1), value.getX(2)]).toEqual([7, 42, 42]);
});

it.each(Object.values(PROJECTION_TYPES))(
  "projects points, lines and fills finitely in %s",
  (type) => {
    // away from the antipode, which the azimuthal projections clip
    const projection = new ProjectionHelper(type, { lat: 10, lon: 20 });
    const collection: FeatureCollection = {
      type: "FeatureCollection",
      features: GEOMETRIES.map(([geometry]) => feature(geometry)),
    };
    for (const geometry of [
      geojson2gpuPolygonFillGeometry(collection, projection),
      geojson2gpuLineSegmentsGeometry(geojsonToLines(collection), projection),
      geojson2gpuPointGeometry(collection, projection),
    ]) {
      const position = geometry.getAttribute("position");
      expect(position.count).toBeGreaterThan(0);
      for (let i = 0; i < position.count; i++) {
        expect(Number.isFinite(position.getX(i))).toBe(true);
        expect(Number.isFinite(position.getY(i))).toBe(true);
      }
    }
  }
);
