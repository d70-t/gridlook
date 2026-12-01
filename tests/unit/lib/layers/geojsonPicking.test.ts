import { readFileSync } from "node:fs";

import type { Feature, FeatureCollection } from "geojson";
import { expect, it } from "vitest";

import { unwrapLongitude } from "@/lib/layers/geojson.ts";
import { findGeoJsonFeatureAtPoint } from "@/lib/layers/geojsonPicking.ts";
import { geojson2gpuPolygonFillGeometry } from "@/lib/layers/geojsonPolygons.ts";
import {
  ProjectionHelper,
  PROJECTION_TYPES,
} from "@/lib/projection/projectionUtils.ts";

function polygonFeature(
  rings: number[][][],
  properties: Record<string, unknown>
): Feature {
  return {
    type: "Feature",
    properties,
    geometry: { type: "Polygon", coordinates: rings },
  };
}

function collectionOf(features: Feature[]): FeatureCollection {
  return { type: "FeatureCollection", features };
}

const square = (
  west: number,
  south: number,
  size: number,
  properties: Record<string, unknown>
) =>
  polygonFeature(
    [
      [
        [west, south],
        [west + size, south],
        [west + size, south + size],
        [west, south + size],
        [west, south],
      ],
    ],
    properties
  );

it("finds the feature containing a point and misses outside points", () => {
  const collection = collectionOf([
    square(10, 20, 5, { name: "a" }),
    square(40, -10, 5, { name: "b" }),
  ]);

  expect(findGeoJsonFeatureAtPoint(collection, 22, 12)?.properties).toEqual({
    name: "a",
  });
  expect(findGeoJsonFeatureAtPoint(collection, -8, 42)?.properties).toEqual({
    name: "b",
  });
  expect(findGeoJsonFeatureAtPoint(collection, 0, 0)).toBeNull();
  // outside the bbox entirely
  expect(findGeoJsonFeatureAtPoint(collection, 80, 170)).toBeNull();
});

it("excludes points inside holes", () => {
  const withHole = polygonFeature(
    [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      [
        [4, 4],
        [6, 4],
        [6, 6],
        [4, 6],
        [4, 4],
      ],
    ],
    { name: "holed" }
  );
  const collection = collectionOf([withHole]);

  expect(findGeoJsonFeatureAtPoint(collection, 2, 2)?.properties).toEqual({
    name: "holed",
  });
  expect(findGeoJsonFeatureAtPoint(collection, 5, 5)).toBeNull();
});

it("tests every part of a MultiPolygon", () => {
  const multi: Feature = {
    type: "Feature",
    properties: { name: "m" },
    geometry: {
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
            [0, 0],
          ],
        ],
        [
          [
            [20, 20],
            [22, 20],
            [22, 22],
            [20, 22],
            [20, 20],
          ],
        ],
      ],
    },
  };
  const collection = collectionOf([multi]);

  expect(findGeoJsonFeatureAtPoint(collection, 21, 21)?.properties).toEqual({
    name: "m",
  });
  expect(findGeoJsonFeatureAtPoint(collection, 10, 10)).toBeNull();
});

it("handles polygons crossing the antimeridian", () => {
  const crossing = polygonFeature(
    [
      [
        [178, -2],
        [-178, -2],
        [-178, 2],
        [178, 2],
        [178, -2],
      ],
    ],
    { name: "am" }
  );
  const collection = collectionOf([crossing]);

  expect(findGeoJsonFeatureAtPoint(collection, 0, 179.5)?.properties).toEqual({
    name: "am",
  });
  expect(findGeoJsonFeatureAtPoint(collection, 0, -179.5)?.properties).toEqual({
    name: "am",
  });
  expect(findGeoJsonFeatureAtPoint(collection, 0, 170)).toBeNull();
});

it("returns the topmost (last drawn) of overlapping features", () => {
  const collection = collectionOf([
    square(0, 0, 10, { name: "below" }),
    square(5, 5, 10, { name: "above" }),
  ]);

  expect(findGeoJsonFeatureAtPoint(collection, 7, 7)?.properties).toEqual({
    name: "above",
  });
  expect(findGeoJsonFeatureAtPoint(collection, 2, 2)?.properties).toEqual({
    name: "below",
  });
});

it.each([
  ["south", -70, -90],
  ["north", 70, 90],
])("picks inside a ring enclosing the %s pole", (_, lat, pole) => {
  // a ring circling the pole at constant latitude, lons 0..350 step 10
  const ring: number[][] = [];
  for (let lon = 0; lon <= 350; lon += 10) {
    ring.push([lon, lat]);
  }
  ring.push([0, lat]);
  const collection = collectionOf([polygonFeature([ring], { name: "polar" })]);

  expect(findGeoJsonFeatureAtPoint(collection, pole, 0)?.properties).toEqual({
    name: "polar",
  });
  expect(findGeoJsonFeatureAtPoint(collection, pole, 123)?.properties).toEqual({
    name: "polar",
  });
  expect(
    findGeoJsonFeatureAtPoint(collection, (lat + pole) / 2, -170)?.properties
  ).toEqual({ name: "polar" });
  expect(findGeoJsonFeatureAtPoint(collection, lat - pole / 9, 45)).toBeNull();
  expect(findGeoJsonFeatureAtPoint(collection, 0, 0)).toBeNull();
});

it("ignores degenerate rings", () => {
  const degenerate = polygonFeature(
    [
      [
        [0, 0],
        [1, 1],
        [0, 0],
      ],
    ],
    { name: "degenerate" }
  );

  expect(
    findGeoJsonFeatureAtPoint(collectionOf([degenerate]), 0.5, 0.5)
  ).toBeNull();
});

function geometryFeature(
  geometry: Feature["geometry"],
  properties: Record<string, unknown>
): Feature {
  return { type: "Feature", properties, geometry };
}

it("picks lines within the tolerance only", () => {
  const collection = collectionOf([
    geometryFeature(
      {
        type: "LineString",
        coordinates: [
          [0, 0],
          [10, 0],
        ],
      },
      { name: "equator" }
    ),
    geometryFeature(
      {
        type: "MultiLineString",
        coordinates: [
          [
            [20, 10],
            [20, 20],
          ],
          [
            [30, 10],
            [30, 20],
          ],
        ],
      },
      { name: "meridians" }
    ),
  ]);

  expect(
    findGeoJsonFeatureAtPoint(collection, 0.4, 5, 0.5)?.properties
  ).toEqual({ name: "equator" });
  expect(findGeoJsonFeatureAtPoint(collection, 0.6, 5, 0.5)).toBeNull();
  // beyond the end of the line
  expect(findGeoJsonFeatureAtPoint(collection, 0, 10.6, 0.5)).toBeNull();
  expect(
    findGeoJsonFeatureAtPoint(collection, 15, 30.2, 0.5)?.properties
  ).toEqual({ name: "meridians" });
  // without a tolerance a line has no area to hit
  expect(findGeoJsonFeatureAtPoint(collection, 0.4, 5)).toBeNull();
});

it("measures the distance to a line on the ground, not in degrees", () => {
  const collection = collectionOf([
    geometryFeature(
      {
        type: "LineString",
        coordinates: [
          [10, 50],
          [10, 70],
        ],
      },
      { name: "north" }
    ),
  ]);

  // at 60 degrees north one degree of longitude is half a degree of arc
  expect(findGeoJsonFeatureAtPoint(collection, 60, 10.9, 0.5)).not.toBeNull();
  expect(findGeoJsonFeatureAtPoint(collection, 60, 11.1, 0.5)).toBeNull();
});

it("picks lines crossing the antimeridian", () => {
  const collection = collectionOf([
    geometryFeature(
      {
        type: "LineString",
        coordinates: [
          [170, 0],
          [-170, 0],
        ],
      },
      { name: "dateline" }
    ),
  ]);

  expect(
    findGeoJsonFeatureAtPoint(collection, 0.1, 179, 0.5)?.properties
  ).toEqual({ name: "dateline" });
  expect(
    findGeoJsonFeatureAtPoint(collection, 0.1, -175, 0.5)?.properties
  ).toEqual({ name: "dateline" });
  // the line takes the short way round, not the one through Greenwich
  expect(findGeoJsonFeatureAtPoint(collection, 0, 0, 0.5)).toBeNull();
});

it("picks points within the tolerance, across the antimeridian and at a pole", () => {
  const collection = collectionOf([
    geometryFeature({ type: "Point", coordinates: [10, 20] }, { name: "a" }),
    geometryFeature(
      {
        type: "MultiPoint",
        coordinates: [
          [179.9, 0],
          [0, 90],
        ],
      },
      { name: "b" }
    ),
  ]);

  expect(
    findGeoJsonFeatureAtPoint(collection, 20.2, 10.2, 0.5)?.properties
  ).toEqual({ name: "a" });
  expect(findGeoJsonFeatureAtPoint(collection, 21, 10, 0.5)).toBeNull();
  expect(findGeoJsonFeatureAtPoint(collection, 20, 10)?.properties).toEqual({
    name: "a",
  });
  expect(
    findGeoJsonFeatureAtPoint(collection, 0, -179.9, 0.5)?.properties
  ).toEqual({ name: "b" });
  // every longitude meets at the pole
  expect(
    findGeoJsonFeatureAtPoint(collection, 89.8, 123, 0.5)?.properties
  ).toEqual({ name: "b" });
});

it("picks points above lines above fills", () => {
  const collection = collectionOf([
    geometryFeature({ type: "Point", coordinates: [5, 5] }, { name: "point" }),
    geometryFeature(
      {
        type: "LineString",
        coordinates: [
          [0, 5],
          [10, 5],
        ],
      },
      { name: "line" }
    ),
    square(0, 0, 10, { name: "fill" }),
  ]);
  const nameAt = (lat: number, lon: number) =>
    findGeoJsonFeatureAtPoint(collection, lat, lon, 0.5)?.properties?.name;

  expect(nameAt(5, 5)).toBe("point");
  expect(nameAt(5, 8)).toBe("line");
  expect(nameAt(8, 8)).toBe("fill");
});

it("looks into GeometryCollections, nested ones included", () => {
  const collection = collectionOf([
    geometryFeature(
      {
        type: "GeometryCollection",
        geometries: [
          { type: "Point", coordinates: [50, 50] },
          {
            type: "GeometryCollection",
            geometries: [square(60, 60, 10, {}).geometry],
          },
        ],
      },
      { name: "collection" }
    ),
  ]);

  expect(
    findGeoJsonFeatureAtPoint(collection, 50, 50, 0.5)?.properties
  ).toEqual({ name: "collection" });
  expect(
    findGeoJsonFeatureAtPoint(collection, 65, 65, 0.5)?.properties
  ).toEqual({ name: "collection" });
  expect(findGeoJsonFeatureAtPoint(collection, 55, 55, 0.5)).toBeNull();
});

it("picks the basins wherever their fills are drawn", () => {
  // simplified real basins: one encloses the South Pole, its neighbour wraps
  // 190 degrees of longitude around it, others cross the antimeridian
  const basins: FeatureCollection = JSON.parse(
    readFileSync(
      new URL(
        "../../../fixtures/antarctic_basins_simplified.geojson",
        import.meta.url
      ),
      "utf8"
    )
  );
  const helper = new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, {
    lat: 0,
    lon: 0,
  });
  expect(findGeoJsonFeatureAtPoint(basins, -90, 17)?.properties?.basin).toBe(1);

  // the centroid of every fill triangle of a basin picks that basin
  for (const feature of basins.features) {
    const single: FeatureCollection = {
      type: "FeatureCollection",
      features: [feature],
    };
    const latLon = geojson2gpuPolygonFillGeometry(single, helper).getAttribute(
      "latLon"
    );
    for (let i = 0; i < latLon.count; i += 3 * 50) {
      const lat =
        (latLon.getX(i) + latLon.getX(i + 1) + latLon.getX(i + 2)) / 3;
      const lonA = latLon.getY(i);
      const lon =
        (lonA +
          unwrapLongitude(latLon.getY(i + 1), lonA) +
          unwrapLongitude(latLon.getY(i + 2), lonA)) /
        3;
      // a sliver whose corners coincide in float32 has no inside
      const corners = [0, 1, 2].map(
        (corner) => `${latLon.getX(i + corner)},${latLon.getY(i + corner)}`
      );
      if (new Set(corners).size < 3) {
        continue;
      }
      expect(
        findGeoJsonFeatureAtPoint(basins, lat, lon)?.properties?.basin
      ).toBe(feature.properties?.basin);
    }
  }
});

it("keeps a hole whole that lies across the first meridian of a polar ring", () => {
  // the ring around the South Pole starts at 180 degrees, where the hole is
  const rings = [
    [
      [-180, -60],
      [-90, -60],
      [0, -60],
      [90, -60],
      [180, -60],
    ],
    [
      [175, -75],
      [-175, -75],
      [-175, -70],
      [175, -70],
      [175, -75],
    ],
  ];
  const collection = collectionOf([polygonFeature(rings, { name: "cap" })]);
  for (const lon of [-178, 178, 180, -180]) {
    expect(findGeoJsonFeatureAtPoint(collection, -72, lon)).toBeNull();
  }
  for (const [lat, lon] of [
    [-72, 170],
    [-72, -170],
    [-65, 180],
    [-80, 180],
    [-90, 0],
  ]) {
    expect(
      findGeoJsonFeatureAtPoint(collection, lat, lon),
      `${lat},${lon}`
    ).not.toBeNull();
  }

  // the fill is triangulated from the same rings
  const triangles = geojson2gpuPolygonFillGeometry(
    collection,
    new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, {
      lat: 0,
      lon: 0,
    })
  ).getAttribute("latLon");
  // no triangle corner inside the hole, as there would be were it ignored
  for (let i = 0; i < triangles.count; i++) {
    const inHole =
      Math.abs(triangles.getY(i)) > 175.5 &&
      triangles.getX(i) > -74.5 &&
      triangles.getX(i) < -70.5;
    expect(inHole).toBe(false);
  }
});

it("does not hang on longitudes far out of range", () => {
  const collection = collectionOf([
    {
      type: "Feature",
      properties: { name: "far" },
      geometry: {
        type: "GeometryCollection",
        geometries: [
          { type: "Point", coordinates: [1e300, 5] },
          {
            type: "LineString",
            coordinates: [
              [1e300, 0],
              [-1e21, 10],
            ],
          },
        ],
      },
    },
  ]);
  expect(findGeoJsonFeatureAtPoint(collection, 50, 50, 1)).toBeNull();
});
