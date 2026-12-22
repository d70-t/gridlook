import { readFileSync } from "node:fs";

import { fromArrayBuffer } from "geotiff";
import { describe, expect, it, vi } from "vitest";

import {
  buildReprojectionMesh,
  createCrsTransform,
  getProjectedEpsgCode,
  lookupGeoTiffCRS,
  POLE_GEOTIFF_MESSAGE,
  triangulateGrid,
} from "@/lib/layers/geotiffReprojection.ts";

const fixture = readFileSync(
  new URL("./fixtures/utm-zone-12n.tif", import.meta.url)
);
const polarFixture = readFileSync(
  new URL("./fixtures/polar-stereographic-north.tif", import.meta.url)
);

// WGS 84 / NSIDC Sea Ice Polar Stereographic North, as proj4 takes it; the
// EPSG database entry (mocked below) resolves to the same projection.
const NSIDC_NORTH =
  "+proj=stere +lat_0=90 +lat_ts=70 +lon_0=-45 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";

// ETRS89 / UTM zone 32N: not among proj4's built-in definitions, so it has
// to come from the EPSG database, mocked here like in crsLookup.test.ts.
const ETRS89_UTM32 =
  'PROJCS["ETRS89 / UTM zone 32N",GEOGCS["ETRS89",DATUM["European_Terrestrial_Reference_System_1989",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",9],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';

vi.mock("@/lib/data/epsgDatabase.ts", () => ({
  loadEPSGDatabase: vi.fn(
    async () =>
      new Map([
        [25832, ETRS89_UTM32],
        [3413, NSIDC_NORTH],
      ])
  ),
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

function lonLatBounds(mesh: { latLon: Float32Array }) {
  const bounds = {
    minLat: Infinity,
    maxLat: -Infinity,
    minLon: Infinity,
    maxLon: -Infinity,
  };
  for (let i = 0; i < mesh.latLon.length / 2; i++) {
    bounds.minLat = Math.min(bounds.minLat, mesh.latLon[i * 2]);
    bounds.maxLat = Math.max(bounds.maxLat, mesh.latLon[i * 2]);
    bounds.minLon = Math.min(bounds.minLon, mesh.latLon[i * 2 + 1]);
    bounds.maxLon = Math.max(bounds.maxLon, mesh.latLon[i * 2 + 1]);
  }
  return bounds;
}

async function buildFixtureMesh(bytes = fixture, expectedCrs = "EPSG:32612") {
  const tiff = await fromArrayBuffer(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  );
  const image = await tiff.getImage();
  const crs = await lookupGeoTiffCRS(image.getGeoKeys());
  expect(crs).toBe(expectedCrs);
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

it("buildReprojectionMesh places an exact half-turn west of the raster centre", () => {
  // The centre is at 0° and the first pixel centre is at -180°.
  const mesh = buildReprojectionMesh(
    { width: 4, height: 2, origin: [-225, 1], resolution: [90, -1] },
    {
      toLonLat: (x, y) => [x, y],
      fromLonLat: (lon, lat) => [lon, lat],
    }
  );
  expect(lonLatBounds(mesh)).toMatchObject({ minLon: -180, maxLon: 90 });
});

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

describe("triangulateGrid", () => {
  it("seeds the reprojector with its own triangle winding", () => {
    // The reprojector's rectangle seed winds (p3, p0, p2): a positive orient
    // in UV space. Grid cells wound the other way made its Delaunay
    // legalization flip the wrong edges, so polar rasters never converged.
    const { uvs, triangles, halfedges } = triangulateGrid(3, 2);
    expect(triangles.length).toBe(3 * 2 * 2 * 3);
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
      const orient =
        (uvs[2 * b] - uvs[2 * c]) * (uvs[2 * a + 1] - uvs[2 * c + 1]) -
        (uvs[2 * b + 1] - uvs[2 * c + 1]) * (uvs[2 * a] - uvs[2 * c]);
      expect(orient).toBeGreaterThan(0);
    }
    for (let e = 0; e < halfedges.length; e++) {
      if (halfedges[e] !== -1) {
        expect(halfedges[halfedges[e]]).toBe(e);
      }
    }
  });
});

describe("buildReprojectionMesh near a pole", () => {
  it("drapes a polar stereographic fixture as a fan around its meridian", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const mesh = await buildFixtureMesh(polarFixture, NSIDC_NORTH);
      // 2000 km x 2800 km over Greenland in EPSG:3413: corners at 104 W and
      // 14 E near 79 N, the top edge peaking at 84.5 N on the 45 W meridian,
      // and the bottom edge from 61 W to 29 W at 58 N (pyproj).
      const { minLat, maxLat, minLon, maxLon } = lonLatBounds(mesh);
      expect(minLat).toBeGreaterThan(57.5);
      expect(minLat).toBeLessThan(58.7);
      expect(maxLat).toBeGreaterThan(83.5);
      expect(maxLat).toBeLessThan(84.6);
      expect(minLon).toBeGreaterThan(-104.5);
      expect(minLon).toBeLessThan(-101);
      expect(maxLon).toBeGreaterThan(11);
      expect(maxLon).toBeLessThan(14.5);
      // The refinement converged: no "did not converge" warning.
      expect(warn).not.toHaveBeenCalled();
      const vertexCount = mesh.latLon.length / 2;
      for (let i = 0; i < vertexCount; i++) {
        expect(mesh.uv[i * 2]).toBeGreaterThanOrEqual(0);
        expect(mesh.uv[i * 2]).toBeLessThanOrEqual(1);
        expect(mesh.uv[i * 2 + 1]).toBeGreaterThanOrEqual(0);
        expect(mesh.uv[i * 2 + 1]).toBeLessThanOrEqual(1);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("refuses a raster that contains the pole", () => {
    const transform = createCrsTransform(NSIDC_NORTH);
    expect(() =>
      buildReprojectionMesh(
        {
          width: 100,
          height: 100,
          origin: [-3000000, 3000000],
          resolution: [60000, -60000],
        },
        transform
      )
    ).toThrow(POLE_GEOTIFF_MESSAGE);
  });
});
