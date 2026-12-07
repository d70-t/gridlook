import { expect, it, vi } from "vitest";

import { lookupCRS } from "@/lib/data/crsLookup.ts";

// ETRS89 / UTM zone 32N: not among proj4's built-in definitions.
const ETRS89_UTM32 =
  'PROJCS["ETRS89 / UTM zone 32N",GEOGCS["ETRS89",DATUM["European_Terrestrial_Reference_System_1989",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",9],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';

const AttributeName = {
  CRS_WKT: "crs_wkt",
  SPATIAL_REF: "spatial_ref",
} as const;

vi.mock("@developmentseed/epsg/all", () => ({
  default: vi.fn(async () => new Map([[25832, ETRS89_UTM32]])),
}));
vi.mock("@developmentseed/epsg/all.csv.gz?url", () => ({ default: "" }));

it("passes a WKT string through", async () => {
  expect(await lookupCRS({ [AttributeName.CRS_WKT]: ETRS89_UTM32 })).toBe(
    ETRS89_UTM32
  );
  expect(
    await lookupCRS({ [AttributeName.SPATIAL_REF]: "+proj=merc +datum=WGS84" })
  ).toBe("+proj=merc +datum=WGS84");
});

it("resolves a bare EPSG code in a WKT attribute", async () => {
  expect(await lookupCRS({ [AttributeName.SPATIAL_REF]: "EPSG:25832" })).toBe(
    ETRS89_UTM32
  );
  // Codes proj4 defines itself need no database lookup.
  expect(await lookupCRS({ [AttributeName.CRS_WKT]: "epsg:32612" })).toBe(
    "EPSG:32612"
  );
});

it("reads the GeoZarr proj convention", async () => {
  expect(await lookupCRS({ "proj:code": "EPSG:25832" })).toBe(ETRS89_UTM32);
  expect(await lookupCRS({ "proj:epsg": 25832 })).toBe(ETRS89_UTM32);
  expect(await lookupCRS({ "proj:wkt2": ETRS89_UTM32 })).toBe(ETRS89_UTM32);
  expect(
    await lookupCRS({
      "proj:projjson": { id: { authority: "EPSG", code: 25832 } },
    })
  ).toBe(ETRS89_UTM32);
});

it("finds no CRS for an unknown code or without attributes", async () => {
  expect(await lookupCRS({ "proj:code": "EPSG:999999" })).toBeNull();
  expect(
    await lookupCRS({ "proj:projjson": { type: "ProjectedCRS" } })
  ).toBeNull();
  expect(await lookupCRS({})).toBeNull();
});
