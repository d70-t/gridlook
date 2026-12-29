import { expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null });

const { formatLayersParam, legacyMaskToLayersParam, parseLayersParam } =
  await import("@/store/layerUrlState.ts");

const FULL =
  "coastlines,1,10m,123abc;graticules,0,15;volume,1,0.8,ta,ff8800,0.6,hus,0088ff,1;" +
  "streamlines,1,0.4,ua,va,1;mask,1,0.7,versatiles-satellite,0;grid";

it("round-trips every layer kind", () => {
  expect(formatLayersParam(parseLayersParam(FULL))).toBe(FULL);
  expect(parseLayersParam(FULL)[2]).toEqual({
    kind: "volume",
    visible: true,
    opacity: 0.8,
    selections: [
      { variable: "ta", color: "#ff8800", opacity: 0.6 },
      { variable: "hus", color: "#0088ff", opacity: 1 },
    ],
  });
});

it("omits defaults and the default stack", () => {
  expect(formatLayersParam(parseLayersParam(undefined))).toBe("");
  expect(formatLayersParam(parseLayersParam("coastlines,1,50m;grid,1,1"))).toBe(
    ""
  );
  expect(
    formatLayersParam(parseLayersParam("streamlines,1,0.55,,,1;grid"))
  ).toBe("streamlines,1,0.55,,,1;grid");
});

it("falls back on invalid input and always keeps the grid", () => {
  expect(
    formatLayersParam(
      parseLayersParam(
        "bogus;texture;mask,x,7,moon,odd;mask,0;coastlines,1,1m,invalid"
      )
    )
  ).toBe("mask,1,1,moon;coastlines;grid");
});

it("keeps the point sizes of the data grid and ignores invalid ones", () => {
  const param = "coastlines;grid,1,1,2.5,0.35";
  expect(formatLayersParam(parseLayersParam(param))).toBe(param);
  expect(parseLayersParam(param)[1]).toEqual({
    kind: "grid",
    visible: true,
    opacity: 1,
    pointSizeScale: 2.5,
    pointDensityScaling: 0.35,
  });
  expect(parseLayersParam("grid,1,1,99,-1")[0]).toMatchObject({
    pointSizeScale: 1,
    pointDensityScaling: 0,
  });
});

it("translates legacy mask parameters in the old layer order", () => {
  expect(legacyMaskToLayersParam("land", undefined)).toBe(
    "coastlines;mask,1,1,versatiles-osm,0,1,0;grid"
  );
  expect(legacyMaskToLayersParam("sea", "false")).toBe(
    "coastlines;mask,1,1,versatiles-osm,1,0,0;grid"
  );
  expect(legacyMaskToLayersParam("globe", "true")).toBe(
    "coastlines;grid;mask,1,1,versatiles-satellite,1,1,0"
  );
  expect(legacyMaskToLayersParam("off", "true")).toBeUndefined();
});

it("keeps basemap options, labels off by default", () => {
  const param = "grid;mask,1,1,versatiles-osm,1,0,1";
  expect(formatLayersParam(parseLayersParam(param))).toBe(param);
  expect(parseLayersParam(param)[1]).toMatchObject({
    options: { water: true, land: false, labels: true },
  });
  expect(formatLayersParam(parseLayersParam("grid;mask,1,1,esri,1,1,0"))).toBe(
    "grid;mask,1,1,esri"
  );
});

it("keeps the RGB composite settings", () => {
  const param = "rgb,1,0.9,band,3,2,1,0,0.3,1.5;coastlines;grid";
  expect(formatLayersParam(parseLayersParam(param))).toBe(param);
  expect(parseLayersParam(param)[0]).toEqual({
    kind: "rgb",
    visible: true,
    opacity: 0.9,
    settings: {
      source: "dimension",
      dimension: "band",
      variables: undefined,
      channels: [3, 2, 1],
      low: 0,
      high: 0.3,
      gamma: 1.5,
    },
  });
});

it("keeps an RGB composite of three variables", () => {
  const param = "rgb,1,1,@vars,b04,b03,b02,0,0.3;grid";
  expect(formatLayersParam(parseLayersParam(param))).toBe(param);
  expect(parseLayersParam(param)[0]).toMatchObject({
    kind: "rgb",
    settings: {
      source: "variables",
      dimension: undefined,
      variables: ["b04", "b03", "b02"],
      low: 0,
      high: 0.3,
    },
  });
  // an incomplete choice falls back to a guess from the names
  expect(parseLayersParam("rgb,1,1,@vars,b04,,b02")[0]).toMatchObject({
    settings: { source: "variables", variables: undefined },
  });
});

it("falls back to the RGB defaults and drops them from the URL", () => {
  expect(parseLayersParam("rgb;grid")[0]).toEqual({
    kind: "rgb",
    visible: true,
    opacity: 1,
    settings: {
      source: "dimension",
      dimension: undefined,
      variables: undefined,
      channels: [0, 1, 2],
      low: undefined,
      high: undefined,
      gamma: 1.3,
    },
  });
  expect(
    formatLayersParam(parseLayersParam("rgb,1,1,band,-1,x,2,,0.3,9;grid"))
  ).toBe("rgb,1,1,band,0,1,2,,0.3;grid");
  expect(formatLayersParam(parseLayersParam("rgb,1,1,,0,1,2,,,1.3;grid"))).toBe(
    "rgb;grid"
  );
});

it("keeps a gamma of 1 that an older link asks for", () => {
  expect(formatLayersParam(parseLayersParam("rgb,1,1,,0,1,2,,,1;grid"))).toBe(
    "rgb,1,1,,0,1,2,,,1;grid"
  );
});

const AWKWARD_URLS = [
  "https://example.org/data/basins.geojson",
  "https://example.org/wfs?typeNames=a,b;c&bbox=1,2,3,4&outputFormat=application/json",
  "https://example.org/a::b=c/~user/100%25/x+y (1)!*'.json#frag",
  "https://example.org/Überflutungsflächen/流域.geojson",
  "static/local file.geojson",
];

function geojsonEntries(param: string) {
  return parseLayersParam(param).filter((entry) => entry.kind === "geojson");
}

it("keeps several GeoJSON layers, each at its place in the stack", () => {
  const param =
    "geojson,1,0.35,https~3A~2F~2Fexample.org~2Fa.geojson;coastlines;" +
    "geojson,0,0.8,https~3A~2F~2Fexample.org~2Fb.geojson,ff0000,00ff00,12,area~20km,turbo,0,2.5;" +
    "grid;geojson,1,1,c.json";
  const entries = parseLayersParam(param);
  expect(entries.map((entry) => entry.kind)).toEqual([
    "geojson",
    "coastlines",
    "geojson",
    "grid",
    "geojson",
  ]);
  expect(entries[2]).toEqual({
    kind: "geojson",
    visible: false,
    opacity: 0.8,
    url: "https://example.org/b.geojson",
    style: {
      fillColor: "#ff0000",
      strokeColor: "#00ff00",
      pointSize: 12,
      colorBy: "area km",
      colormap: "turbo",
      rangeLow: 0,
      rangeHigh: 2.5,
    },
  });
  expect(formatLayersParam(entries)).toBe(param);
});

it("round-trips awkward GeoJSON URLs byte for byte, also through the hash", () => {
  const entries = parseLayersParam(
    AWKWARD_URLS.map((_, index) => `geojson,1,0.35,u${index}`).join(";")
  ).map((entry, index) =>
    entry.kind === "geojson"
      ? {
          ...entry,
          url: AWKWARD_URLS[index],
          style: {
            ...entry.style,
            colorBy: "a,b;c::d=e&f %+~",
            // String() writes these as "1e+21" and "-2.5e+30"
            rangeLow: [1e21, -2.5e30, 1e-7, 0, 123456789.125][index],
            rangeHigh: 1e300,
          },
        }
      : entry
  );
  const param = formatLayersParam(entries);
  // nothing the layers format, the hash or URLSearchParams gives a meaning
  expect(param.replace(/[,;]/g, "")).toMatch(/^[A-Za-z0-9._~-]+$/);
  for (const field of param.split(/[,;]/)) {
    expect(field).not.toMatch(/[%+&=:]/);
  }
  expect(parseLayersParam(param)).toEqual(entries);
  expect(formatLayersParam(parseLayersParam(param))).toBe(param);

  // as HashGlobeView reads it and useUrlSync writes it back
  const hash = `https://example.org/data.zarr::varname=tas::layers=${param}`;
  const [, ...params] = hash.split("::");
  const read = new URLSearchParams(params.join("&")).get("layers");
  expect(read).toBe(param);
  expect(
    geojsonEntries(read!).map((entry) => "url" in entry && entry.url)
  ).toEqual(AWKWARD_URLS);
});

it("falls back to the GeoJSON defaults for empty and invalid fields", () => {
  const defaults = {
    fillColor: "#3388ff",
    strokeColor: "#88ccff",
    pointSize: 6,
    colorBy: undefined,
    colormap: "viridis",
    rangeLow: undefined,
    rangeHigh: undefined,
  };
  expect(parseLayersParam("geojson,,,a.json")[0]).toEqual({
    kind: "geojson",
    visible: true,
    opacity: 0.35,
    url: "a.json",
    style: defaults,
  });
  expect(
    parseLayersParam("geojson,x,7,a.json,red,12345,0.5,,nope,low,")[0]
  ).toMatchObject({ visible: true, opacity: 0.35, style: defaults });
  expect(parseLayersParam("geojson,1,1,a.json,,,99")[0]).toMatchObject({
    style: { pointSize: 6 },
  });
  // defaults at the end are left out, those before a set field are not
  expect(
    formatLayersParam(parseLayersParam("geojson,1,0.35,a.json,3388ff,88ccff,6"))
  ).toBe("geojson,1,0.35,a.json;grid");
  expect(formatLayersParam(parseLayersParam("geojson,,,a.json,,,,,,,5"))).toBe(
    "geojson,1,0.35,a.json,3388ff,88ccff,6,,viridis,,5;grid"
  );
});

it("drops GeoJSON layers without a URL, repeated URLs and undecodable text", () => {
  expect(
    formatLayersParam(
      parseLayersParam(
        "geojson;geojson,1,1;geojson,1,1,a.json;geojson,0,0.5,a.json;" +
          "geojson,1,1,~ZZ;coastlines;coastlines,1,10m;grid"
      )
    )
  ).toBe("geojson,1,1,a.json;coastlines;grid");
});

it("takes only its own colormaps, not what objects inherit", () => {
  for (const name of [
    "toString",
    "constructor",
    "__proto__",
    "hasOwnProperty",
  ]) {
    expect(parseLayersParam(`geojson,1,1,a.json,,,,,${name}`)[0]).toMatchObject(
      { style: { colormap: "viridis" } }
    );
  }
  expect(parseLayersParam("geojson,1,1,a.json,,,,,turbo")[0]).toMatchObject({
    style: { colormap: "turbo" },
  });
});

it("reads a hand-written exponent whose plus arrived as a space", () => {
  // URLSearchParams turns "1e+21" into "1e 21"
  const read = new URLSearchParams(
    "layers=geojson,1,1,a.json,,,,,,-2.5e+3,1e+21"
  ).get("layers")!;
  expect(read).toContain("1e 21");
  expect(parseLayersParam(read)[0]).toMatchObject({
    style: { rangeLow: -2500, rangeHigh: 1e21 },
  });
});
