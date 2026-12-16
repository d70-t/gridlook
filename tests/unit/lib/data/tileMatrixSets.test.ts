import { expect, it } from "vitest";

import { EARTH_RADIUS_METERS } from "@/lib/camera/cameraSettings.ts";
import { parseMultiscales } from "@/lib/data/multiscales.ts";

const METERS_PER_DEGREE = (Math.PI / 180) * EARTH_RADIUS_METERS;
const MultiscalesKey = {
  TILE_MATRIX_SET: "tile_matrix_set",
  TILE_MATRIX_LIMITS: "tile_matrix_limits",
} as const;

it("derives WorldCRS84Quad resolutions from the zoom", () => {
  const levels = parseMultiscales({
    multiscales: {
      [MultiscalesKey.TILE_MATRIX_SET]: "WorldCRS84Quad",
      [MultiscalesKey.TILE_MATRIX_LIMITS]: { "0": {}, "3": {}, "1": {} },
    },
  });
  expect(levels.map((level) => level.path)).toEqual(["3", "1", "0"]);
  // Zoom 0 is two 256 px tiles over 360°: 0.703125° per cell.
  expect(levels[2].resolution).toBeCloseTo(0.703125 * METERS_PER_DEGREE, 6);
  expect(levels[0].resolution).toBeCloseTo(
    (0.703125 / 8) * METERS_PER_DEGREE,
    6
  );
});

it("reads an inline OGC tile matrix set with a CRS URI", () => {
  const levels = parseMultiscales({
    multiscales: {
      [MultiscalesKey.TILE_MATRIX_SET]: {
        id: "WorldCRS84Quad",
        crs: { uri: "http://www.opengis.net/def/crs/OGC/1.3/CRS84" },
        tileMatrices: [
          {
            id: "0",
            scaleDenominator: 279541132.0143589,
            cellSize: 0.703125,
            cornerOfOrigin: "topLeft",
            pointOfOrigin: [-180, 90],
            tileWidth: 256,
            tileHeight: 256,
            matrixWidth: 2,
            matrixHeight: 1,
          },
          {
            id: "1",
            scaleDenominator: 139770566.0071794,
            cellSize: 0.3515625,
            cornerOfOrigin: "topLeft",
            pointOfOrigin: [-180, 90],
            tileWidth: 256,
            tileHeight: 256,
            matrixWidth: 4,
            matrixHeight: 2,
          },
        ],
      },
    },
  });
  expect(levels.map((level) => level.path)).toEqual(["1", "0"]);
  expect(levels[0].resolution).toBeCloseTo(0.3515625 * METERS_PER_DEGREE, 6);
  expect(levels[1].resolution).toBeCloseTo(0.703125 * METERS_PER_DEGREE, 6);
});

it("takes a projected inline set's cell size as metres", () => {
  const levels = parseMultiscales({
    multiscales: {
      [MultiscalesKey.TILE_MATRIX_SET]: {
        crs: "http://www.opengis.net/def/crs/EPSG/0/3857",
        tileMatrices: [{ id: "5", cellSize: 4891.96981025128 }],
      },
    },
  });
  expect(levels).toEqual([{ path: "5", resolution: 4891.96981025128 }]);
});

it("skips tile matrices that are not objects", () => {
  const levels = parseMultiscales({
    multiscales: {
      [MultiscalesKey.TILE_MATRIX_SET]: {
        crs: "EPSG:32612",
        tileMatrices: [null, { id: "0", cellSize: 10 }],
      },
    },
  });
  expect(levels).toEqual([{ path: "0", resolution: 10 }]);
});
