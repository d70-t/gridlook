/* eslint-disable camelcase */
import { expect, it } from "vitest";

import {
  assertSupportedIgeo7,
  averageCells,
  buildIgeo7Grid,
  getIgeo7Cells,
} from "@/lib/grids/igeo7Calculations.ts";
import {
  DggsCompression,
  type TZarrDggsMetadata,
} from "@/lib/types/GlobeTypes.ts";

const { RANGES, COMPACTED } = DggsCompression;

const metadata = {
  name: "igeo7",
  refinement_level: 3,
  coordinate: "cell_id_ranges",
  compression: RANGES,
  ellipsoid: { name: "wgs84", inverse_flattening: 298.257223563 },
} as unknown as TZarrDggsMetadata;

it("expands ranges including both ends", () => {
  // ...0404, 0405, 0406, 0410
  const ids = BigUint64Array.of(0x004240413fffffffn, 0x004240423fffffffn);

  const { slots, level, valueCells } = getIgeo7Cells(ids, 10, RANGES);
  const ends = getIgeo7Cells(ids, 10, undefined).slots;

  expect(Array.from(slots)).toEqual([0, 1, 2, 3].map((k) => ends[0] + k));
  expect(slots[3]).toBe(ends[1]);
  expect(level).toBe(10);
  expect(Array.from(valueCells)).toEqual([0, 1, 2, 3]);
});

it("averages grids with too many cells to a coarser level", () => {
  // all ids of base cell 00 at level 8: 7^8 values, drawn as 7^7 cells
  const ids = BigUint64Array.of(0x0000000fffffffffn, 0x0db6db6fffffffffn);

  const { slots, level, valueCells } = getIgeo7Cells(ids, 8, RANGES);

  expect(level).toBe(7);
  expect(slots).toHaveLength(7 ** 7);
  expect(slots.at(-1)).toBe(7 ** 7 - 1);
  expect(Array.from(valueCells.subarray(5, 9))).toEqual([0, 0, 1, 1]);
});

it("averages the valid values of a cell", () => {
  const data = Float32Array.of(1, NaN, 3, NaN, 5);

  expect(averageCells(data, Uint32Array.of(0, 0, 0, 1, 2), 3)).toEqual(
    Float32Array.of(2, NaN, 5)
  );
  expect(() => averageCells(data, Uint32Array.of(0), 1)).toThrow("5 values");
});

it("reads ids stored as signed integers", () => {
  const ids = BigUint64Array.of(0xb007ffffffffffffn);

  expect(getIgeo7Cells(new BigInt64Array(ids.buffer), 3, undefined)).toEqual(
    getIgeo7Cells(ids, 3, undefined)
  );
});

it("rejects ids it cannot place", () => {
  const id = BigUint64Array.of(0x0007ffffffffffffn);
  const global = BigUint64Array.of(0x0000000000ffffffn, 0xbdb6db6db6ffffffn);

  expect(() => getIgeo7Cells(id, 2, undefined)).toThrow("level 2");
  expect(() => getIgeo7Cells(id, 4, undefined)).toThrow("level 4");
  expect(() => getIgeo7Cells(id, 3, COMPACTED)).toThrow("Compacted");
  expect(() => getIgeo7Cells(global, 12, RANGES)).toThrow("can be loaded");
});

it("rejects orientations and ellipsoids DGGAL does not offer", () => {
  expect(() => assertSupportedIgeo7(metadata)).not.toThrow();
  expect(() =>
    assertSupportedIgeo7({ ...metadata, dggs_vert0_lon: 0 })
  ).toThrow("orientation");
  expect(() =>
    assertSupportedIgeo7({ ...metadata, ellipsoid: { radius: 6370997 } })
  ).toThrow("WGS84");
});

it.each([
  // Computed with DGGRID, latitudes converted from authalic to WGS84.
  { level: 3, id: 0x0007ffffffffffffn, lon: 11.2, lat: 58.39714591081 },
  {
    level: 3,
    id: 0x28afffffffffffffn,
    lon: -62.7900664308,
    lat: 11.4606357976,
  },
  {
    level: 3,
    id: 0x730fffffffffffffn,
    lon: -111.0774450789,
    lat: -40.6428134337,
  },
  { level: 9, id: 0x00cc81d3ffffffffn, lon: 24.3881518036, lat: 53.6939823305 },
])("places cell $id where DGGRID does", async ({ level, id, lon, lat }) => {
  const cells = getIgeo7Cells(BigUint64Array.of(id), level, undefined);

  const grid = await buildIgeo7Grid(cells);

  expect(grid.longitudes[0]).toBeCloseTo(lon, 7);
  expect(grid.latitudes[0]).toBeCloseTo(lat, 7);
});

it("covers the globe with hexagons and twelve pentagons", async () => {
  const level = 2;
  const ids = BigUint64Array.of(0x003fffffffffffffn, 0xbdbfffffffffffffn);

  const cells = getIgeo7Cells(ids, level, RANGES);
  const { slots } = cells;
  const grid = await buildIgeo7Grid(cells);

  const trianglesPerCell = new Array<number>(slots.length).fill(0);
  let area = 0;
  for (let at = 0; at < grid.dataIndices!.length; at += 3) {
    const [a, b, c] = grid.dataIndices!.subarray(at, at + 3);
    expect([b, c]).toEqual([a, a]);
    trianglesPerCell[a]++;
    area += triangleArea(grid.vertices.subarray(at * 3, at * 3 + 9));
  }
  const count = (triangles: number) =>
    trianglesPerCell.filter((n) => n === triangles).length;
  expect(slots).toHaveLength(12 * 7 ** level);
  expect(count(4)).toBe(10 * 7 ** level - 10);
  expect(count(3)).toBe(12);
  // the ids missing around the pentagons
  expect(count(0)).toBe(slots.length - 10 * 7 ** level - 2);
  expect(grid.latitudes.filter(Number.isNaN)).toHaveLength(count(0));
  // no gaps and no overlaps
  expect(area).toBeCloseTo(4 * Math.PI, 4);
});

/** Area on the unit sphere (Van Oosterom and Strackee). */
function triangleArea(v: Float32Array) {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = v;
  const volume =
    ax * (by * cz - bz * cy) +
    ay * (bz * cx - bx * cz) +
    az * (bx * cy - by * cx);
  const ab = ax * bx + ay * by + az * bz;
  const bc = bx * cx + by * cy + bz * cz;
  const ca = cx * ax + cy * ay + cz * az;
  return 2 * Math.atan2(Math.abs(volume), 1 + ab + bc + ca);
}
