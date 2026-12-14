import { readFileSync } from "node:fs";

import { fromArrayBuffer } from "geotiff";
import { describe, expect, it, vi } from "vitest";

import {
  buildReprojectionMesh,
  createCrsTransform,
  getProjectedEpsgCode,
  lookupGeoTiffCRS,
} from "@/lib/layers/geotiffReprojection.ts";

const fixture = readFileSync(
  new URL("./fixtures/utm-zone-12n.tif", import.meta.url)
);

// ETRS89 / UTM zone 32N: not among proj4's built-in definitions, so it has
// to come from the EPSG database, mocked here like in crsLookup.test.ts.
const ETRS89_UTM32 =
  'PROJCS["ETRS89 / UTM zone 32N",GEOGCS["ETRS89",DATUM["European_Terrestrial_Reference_System_1989",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",9],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';

vi.mock("@/lib/data/epsgDatabase.ts", () => ({
  loadEPSGDatabase: vi.fn(async () => new Map([[25832, ETRS89_UTM32]])),
}));

describe("getProjectedEpsgCode", () => {
  it("reads the projected EPSG code", () => {
    expect(
      getProjectedEpsgCode({
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 32612,
      })
    ).toBe(32612);
  });

  it("leaves lon/lat rasters to the equirectangular path", () => {
    expect(
      getProjectedEpsgCode({ GTModelTypeGeoKey: 2, GeographicTypeGeoKey: 4326 })
    ).toBeUndefined();
  });

  it("has no code for user-defined or missing projections", () => {
    expect(
      getProjectedEpsgCode({
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 32767,
      })
    ).toBeUndefined();
    expect(getProjectedEpsgCode(null)).toBeUndefined();
  });
});

describe("lookupGeoTiffCRS", () => {
  it("resolves codes proj4 defines without the database", async () => {
    expect(
      await lookupGeoTiffCRS({
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 32612,
      })
    ).toBe("EPSG:32612");
  });

  it("resolves other codes through the EPSG database", async () => {
    expect(
      await lookupGeoTiffCRS({
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 25832,
      })
    ).toBe(ETRS89_UTM32);
  });

  it("has no CRS for geographic, user-defined or unknown projections", async () => {
    expect(
      await lookupGeoTiffCRS({
        GTModelTypeGeoKey: 2,
        GeographicTypeGeoKey: 4326,
      })
    ).toBeNull();
    expect(
      await lookupGeoTiffCRS({
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 32767,
      })
    ).toBeNull();
    expect(
      await lookupGeoTiffCRS({
        GTModelTypeGeoKey: 1,
        ProjectedCSTypeGeoKey: 99999,
      })
    ).toBeNull();
    expect(await lookupGeoTiffCRS(null)).toBeNull();
  });
});

async function buildFixtureMesh() {
  const tiff = await fromArrayBuffer(
    fixture.buffer.slice(
      fixture.byteOffset,
      fixture.byteOffset + fixture.byteLength
    )
  );
  const image = await tiff.getImage();
  const crs = await lookupGeoTiffCRS(image.getGeoKeys());
  expect(crs).toBe("EPSG:32612");
  const [originX, originY] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  return buildReprojectionMesh(
    {
      width: image.getWidth(),
      height: image.getHeight(),
      origin: [originX, originY],
      resolution: [resolutionX, resolutionY],
    },
    createCrsTransform(crs!)
  );
}

describe("buildReprojectionMesh", () => {
  it("drapes a UTM fixture over lon/lat with in-range UVs", async () => {
    const mesh = await buildFixtureMesh();
    const vertexCount = mesh.latLon.length / 2;
    expect(vertexCount).toBeGreaterThanOrEqual(4);
    expect(mesh.uv.length).toBe(mesh.latLon.length);
    expect(mesh.triangles.length % 3).toBe(0);
    for (let i = 0; i < vertexCount; i++) {
      // 320 km x 240 km around 46 N, 110 W inside UTM zone 12.
      expect(mesh.latLon[i * 2]).toBeGreaterThan(43.5);
      expect(mesh.latLon[i * 2]).toBeLessThan(46.2);
      expect(mesh.latLon[i * 2 + 1]).toBeGreaterThan(-112.4);
      expect(mesh.latLon[i * 2 + 1]).toBeLessThan(-108.1);
      expect(mesh.uv[i * 2]).toBeGreaterThanOrEqual(0);
      expect(mesh.uv[i * 2]).toBeLessThanOrEqual(1);
      expect(mesh.uv[i * 2 + 1]).toBeGreaterThanOrEqual(0);
      expect(mesh.uv[i * 2 + 1]).toBeLessThanOrEqual(1);
    }
    for (const index of mesh.triangles) {
      expect(index).toBeLessThan(vertexCount);
    }
  });

  it("unwraps longitudes across the antimeridian", () => {
    const transform = createCrsTransform(
      // WGS 84 / UTM zone 60N straddles 180 E.
      'PROJCS["WGS 84 / UTM zone 60N",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",177],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]'
    );
    const mesh = buildReprojectionMesh(
      {
        width: 16,
        height: 16,
        origin: [500000, 7000000],
        resolution: [20000, -20000],
      },
      transform
    );
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (let i = 0; i < mesh.latLon.length / 2; i++) {
      minLon = Math.min(minLon, mesh.latLon[i * 2 + 1]);
      maxLon = Math.max(maxLon, mesh.latLon[i * 2 + 1]);
    }
    // 320 km wide at 63 N is about 7 degrees; a wrap would make it 350+.
    expect(maxLon - minLon).toBeLessThan(8);
    expect(Math.abs(minLon)).toBeGreaterThan(176);
  });
});
