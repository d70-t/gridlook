import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createGzip } from "node:zlib";

import type { GeometryCollection, Polygon } from "geojson";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import {
  isSupportedGeoJsonLayerFile,
  MAX_GEOJSON_LAYER_BYTES,
  parseGeoJson,
  readGeoJsonLayerFile,
  loadGeoJsonLayerFromUrl,
  geoJsonLayerNameFromUrl,
} from "@/lib/layers/geojsonLayerFormats.ts";

const polygon = {
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ],
  ],
};

const featureCollection = JSON.stringify({
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { name: "a" }, geometry: polygon }],
});

// A real server, so the download runs through axios and fetch as in the
// browser: /huge and /huge.gz send 1 MB blocks for as long as they are read.
const BLOCK = Buffer.alloc(1024 * 1024, " ");
let endlessResponsesOpen = 0;
let origin = "";
let lastUserAgent: string | undefined;

function sendWithoutEnd(
  target: NodeJS.WritableStream,
  response: ServerResponse
) {
  endlessResponsesOpen += 1;
  response.on("close", () => {
    endlessResponsesOpen -= 1;
  });
  const send = () => {
    while (!response.destroyed) {
      if (!target.write(BLOCK)) {
        target.once("drain", send);
        return;
      }
    }
  };
  send();
}

const server = createServer((request, response) => {
  lastUserAgent = request.headers["user-agent"];
  if (request.url === "/basins.geojson") {
    // a byte order mark, and a character split between two chunks
    const body = Buffer.from(
      `\uFEFF${featureCollection.replace('"a"', '"ä"')}`
    );
    const split = body.indexOf(0xc3) + 1;
    response.write(body.subarray(0, split));
    setTimeout(() => response.end(body.subarray(split)), 20);
  } else if (request.url === "/error") {
    response.statusCode = 500;
    sendWithoutEnd(response, response);
  } else if (request.url === "/cut") {
    response.write(featureCollection.slice(0, 20));
    setTimeout(() => response.destroy(), 20);
  } else if (request.url === "/huge") {
    sendWithoutEnd(response, response);
  } else if (request.url === "/huge.gz") {
    response.setHeader("Content-Encoding", "gzip");
    const gzip = createGzip();
    gzip.pipe(response);
    response.on("close", () => gzip.destroy());
    sendWithoutEnd(gzip, response);
  } else {
    response.statusCode = 404;
    response.end();
  }
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

it("accepts .geojson/.json files as GeoJSON layers", () => {
  expect(isSupportedGeoJsonLayerFile(new File([], "basins.geojson"))).toBe(
    true
  );
  expect(isSupportedGeoJsonLayerFile(new File([], "BASINS.JSON"))).toBe(true);
  expect(
    isSupportedGeoJsonLayerFile(
      new File([], "download", { type: "application/geo+json" })
    )
  ).toBe(true);
  expect(isSupportedGeoJsonLayerFile(new File([], "layer.png"))).toBe(false);
});

it("parses a FeatureCollection", () => {
  const { data: parsed, warning } = parseGeoJson(featureCollection);
  expect(warning).toBeUndefined();
  expect(parsed.type).toBe("FeatureCollection");
  expect(parsed.features).toHaveLength(1);
  expect(parsed.features[0].properties).toEqual({ name: "a" });
});

it("wraps a single Feature into a collection", () => {
  const { data: parsed } = parseGeoJson(
    JSON.stringify({
      type: "Feature",
      properties: { id: 3 },
      geometry: polygon,
    })
  );
  expect(parsed.features).toHaveLength(1);
  expect(parsed.features[0].properties).toEqual({ id: 3 });
  expect(parsed.features[0].geometry).toEqual(polygon);
});

it.each([
  { type: "Point", coordinates: [1, 2] },
  { type: "MultiPoint", coordinates: [[1, 2]] },
  {
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 1],
    ],
  },
  {
    type: "MultiLineString",
    coordinates: [
      [
        [0, 0],
        [1, 1],
      ],
    ],
  },
  polygon,
  { type: "MultiPolygon", coordinates: [polygon.coordinates] },
  { type: "GeometryCollection", geometries: [polygon] },
])("wraps a bare $type into a collection of one feature", (geometry) => {
  const { data: parsed } = parseGeoJson(JSON.stringify(geometry));
  expect(parsed.features).toEqual([
    { type: "Feature", properties: {}, geometry },
  ]);
});

it("rejects malformed JSON", () => {
  expect(() => parseGeoJson("{not json")).toThrow("not valid JSON");
});

it("rejects roots that are not GeoJSON", () => {
  expect(() => parseGeoJson('"just a string"')).toThrow("FeatureCollection");
  expect(() => parseGeoJson("null")).toThrow("FeatureCollection");
  expect(() => parseGeoJson("[]")).toThrow("FeatureCollection");
  expect(() => parseGeoJson(JSON.stringify({ type: "Topology" }))).toThrow(
    "FeatureCollection"
  );
});

it("rejects a FeatureCollection without a features array", () => {
  expect(() =>
    parseGeoJson(JSON.stringify({ type: "FeatureCollection" }))
  ).toThrow("features array");
});

const feature = (geometry: unknown, name = "") => ({
  type: "Feature",
  properties: { name },
  geometry,
});

const collectionOf = (features: unknown[]) =>
  JSON.stringify({ type: "FeatureCollection", features });

it("skips features without a location in silence", () => {
  const { data, warning } = parseGeoJson(
    collectionOf([
      feature(polygon, "good"),
      feature(null),
      { type: "Feature", properties: {} },
      // RFC 7946, 3.1: empty coordinates are a geometry without a location
      feature({ type: "Point", coordinates: [] }),
      feature({ type: "Polygon", coordinates: [] }),
      feature({ type: "GeometryCollection", geometries: [] }),
      feature({ type: "GeometryCollection", geometries: [null] }),
    ])
  );
  expect(data.features.map(({ properties }) => properties?.name)).toEqual([
    "good",
  ]);
  expect(warning).toBeUndefined();
});

const BAD_COORDINATES = [
  // a latitude of 200 once made a 1.9 s, 260 000 triangle fill
  {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [0, 200],
        [0, 0],
      ],
    ],
  },
  { type: "LineString", coordinates: [[0, 0], 5, [1, 1]] },
  { type: "Point" },
  { type: "Point", coordinates: [[1, 2]] },
  { type: "Point", coordinates: ["1", "2"] },
  { type: "Point", coordinates: [1] },
  { type: "MultiPoint", coordinates: [[1, null]] },
  { type: "MultiPoint", coordinates: [1, 2] },
  { type: "MultiLineString", coordinates: [[0, 0]] },
  { type: "Polygon", coordinates: [[0, 0]] },
  { type: "MultiPolygon", coordinates: polygon.coordinates },
  { type: "GeometryCollection", geometries: 3 },
  // metres of a projected coordinate system
  { type: "Point", coordinates: [500000, 4649776] },
];

it.each(BAD_COORDINATES)(
  "leaves out a $type whose coordinates are not positions, with a warning",
  (geometry) => {
    const { data, warning } = parseGeoJson(
      collectionOf([
        feature(polygon, "first"),
        feature(geometry, "bad"),
        feature(polygon, "last"),
      ])
    );
    expect(data.features.map(({ properties }) => properties?.name)).toEqual([
      "first",
      "last",
    ]);
    expect(warning).toBe(
      "1 of 3 features were not drawn: they have invalid coordinates"
    );
  }
);

it("leaves out unknown geometry types, with one warning for all that is left out", () => {
  const { data, warning } = parseGeoJson(
    collectionOf([
      feature(polygon),
      feature({ type: "Circle", coordinates: [0, 0] }),
      feature({ type: "toString", coordinates: [0, 0] }),
      feature({ type: "Point", coordinates: [0, 91] }),
      "not a feature",
      feature(null),
    ])
  );
  expect(data.features).toHaveLength(1);
  expect(warning).toBe(
    "3 of 6 features were not drawn: they have invalid coordinates or an unknown geometry type"
  );
});

it("moves a latitude a hair beyond a pole onto it", () => {
  const { data, warning } = parseGeoJson(
    JSON.stringify({
      type: "MultiPoint",
      coordinates: [
        [10, 90.0000001],
        [10, -90.0000001],
      ],
    })
  );
  expect(warning).toBeUndefined();
  expect(data.features[0].geometry).toEqual({
    type: "MultiPoint",
    coordinates: [
      [10, 90],
      [10, -90],
    ],
  });
});

it("keeps the good members of a GeometryCollection, whatever their order", () => {
  const point = { type: "Point", coordinates: [1, 2] };
  const bad = { type: "Point", coordinates: [1, 200] };
  const unknown = { type: "Circle", coordinates: [1, 2] };
  const nested = { type: "GeometryCollection", geometries: [bad, polygon] };
  for (const geometries of [
    [point, bad, unknown, null, nested],
    [nested, null, unknown, bad, point],
    [bad, point, nested, unknown],
  ]) {
    const { data, warning } = parseGeoJson(
      collectionOf([
        feature(polygon),
        feature({ type: "GeometryCollection", geometries }),
        feature({ type: "GeometryCollection", geometries: [bad, unknown] }),
      ])
    );
    expect(data.features).toHaveLength(2);
    const kept = data.features[1].geometry as GeometryCollection;
    expect(kept.geometries).toHaveLength(2);
    expect(kept.geometries).toContainEqual(point);
    expect(kept.geometries).toContainEqual({
      type: "GeometryCollection",
      geometries: [polygon],
    });
    expect(warning).toBe(
      "1 of 3 features were not drawn, 1 of 3 features were drawn only in part: they have invalid coordinates or an unknown geometry type"
    );
  }
});

it("loads 10 000 good features around a bad one", () => {
  const features = Array.from({ length: 10001 }, (_, index) =>
    feature({
      type: "Point",
      coordinates: [index % 360, index === 5000 ? 1e6 : (index % 180) - 90],
    })
  );
  const { data, warning } = parseGeoJson(collectionOf(features));
  expect(data.features).toHaveLength(10000);
  expect(warning).toBe(
    "1 of 10001 features were not drawn: they have invalid coordinates"
  );
});

it("lets nothing invalid through to the drawing and hover code", () => {
  const { data } = parseGeoJson(
    collectionOf([
      ...BAD_COORDINATES.map((geometry) => feature(geometry)),
      feature({
        type: "GeometryCollection",
        geometries: [...BAD_COORDINATES, polygon],
      }),
    ])
  );
  // only the polygon of the collection is left
  expect(data.features).toHaveLength(1);
  const positions: unknown[] = [];
  const collect = (value: unknown) => {
    if (Array.isArray(value) && !Array.isArray(value[0])) {
      positions.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(collect);
    }
  };
  for (const { geometry } of data.features) {
    for (const member of (geometry as GeometryCollection).geometries) {
      collect((member as Polygon).coordinates);
    }
  }
  expect(positions).toEqual(polygon.coordinates[0]);
});

it("rejects a file of which nothing can be drawn, and says why", () => {
  // projected coordinates throughout
  expect(() =>
    parseGeoJson(
      collectionOf([
        feature({ type: "Point", coordinates: [500000, 4649776] }),
        feature({
          type: "LineString",
          coordinates: [
            [500000, 4649776],
            [500100, 4649876],
          ],
        }),
      ])
    )
  ).toThrow("not longitude and latitude in degrees (WGS 84)");
  expect(() =>
    parseGeoJson(JSON.stringify({ type: "Point", coordinates: [0, 200] }))
  ).toThrow("none of its features can be drawn");
  expect(() =>
    parseGeoJson(collectionOf([feature({ type: "Circle", coordinates: [] })]))
  ).toThrow("none of its features has a geometry type that can be drawn");
  expect(() => parseGeoJson(collectionOf([]))).toThrow(
    "it has no features with a geometry"
  );
  expect(() => parseGeoJson(JSON.stringify(feature(null)))).toThrow(
    "it has no features with a geometry"
  );
});

it("accepts longitudes beyond +/-180 and the poles", () => {
  const geometry = {
    type: "LineString",
    coordinates: [
      [190, 90],
      [-540, -90, 12],
      [1e300, 0],
    ],
  };
  expect(
    parseGeoJson(JSON.stringify(geometry)).data.features[0].geometry
  ).toEqual(geometry);
});

it("rejects oversized files before reading them", async () => {
  const text = vi.fn(() => Promise.resolve(featureCollection));
  const oversized = {
    name: "huge.geojson",
    size: MAX_GEOJSON_LAYER_BYTES + 1,
    text,
  } as unknown as File;
  await expect(readGeoJsonLayerFile(oversized)).rejects.toThrow(
    '"huge.geojson" is larger than the 50 MB limit for GeoJSON layers'
  );
  expect(text).not.toHaveBeenCalled();
});

it("reads a file into a FeatureCollection", async () => {
  const file = new File([featureCollection], "basins.geojson");
  expect((await readGeoJsonLayerFile(file)).data.features).toHaveLength(1);
});

it("loads a URL and parses it", async () => {
  const { data: parsed } = await loadGeoJsonLayerFromUrl(
    `${origin}/basins.geojson`
  );
  expect(parsed.features).toHaveLength(1);
  expect(parsed.features[0].properties).toEqual({ name: "ä" });
  // Firefox would send axios' User-Agent and so need a CORS preflight
  expect(lastUserAgent).not.toMatch(/^axios/);
});

// The limit counts decoded bytes: the compressed response, a few kB per
// 50 MB, would otherwise never reach it.
it.each(["/huge", "/huge.gz"])(
  "cancels the download of %s once it is past the limit",
  async (path) => {
    await expect(loadGeoJsonLayerFromUrl(origin + path)).rejects.toThrow(
      "the response is larger than the 50 MB limit for GeoJSON layers"
    );
    // cancelled, not just no longer read
    await vi.waitFor(() => expect(endlessResponsesOpen).toBe(0), 10000);
  },
  30000
);

it("passes other download errors on, and drops what the server still sends", async () => {
  await expect(loadGeoJsonLayerFromUrl(`${origin}/missing`)).rejects.toThrow(
    "404"
  );
  // an error page without end
  await expect(loadGeoJsonLayerFromUrl(`${origin}/error`)).rejects.toThrow(
    "500"
  );
  await vi.waitFor(() => expect(endlessResponsesOpen).toBe(0), 10000);
});

it("says so when the connection is lost during the download", async () => {
  await expect(loadGeoJsonLayerFromUrl(`${origin}/cut`)).rejects.toThrow(
    "the connection was lost during the download; check the network and try again"
  );
});

it("derives layer names from URL basenames", () => {
  expect(
    geoJsonLayerNameFromUrl("https://host/path/basins.geojson?v=2#top")
  ).toBe("basins.geojson");
  expect(geoJsonLayerNameFromUrl("https://host/dir/river%20basins.json/")).toBe(
    "river basins.json"
  );
  expect(geoJsonLayerNameFromUrl("https://host/dir/100%.json")).toBe(
    "100%.json"
  );
  expect(geoJsonLayerNameFromUrl("")).toBe("GeoJSON layer");
});
