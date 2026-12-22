import {
  writeTriangle,
  type TTriangularGrid,
} from "./triangularCalculations.ts";

import {
  PROJECTION_TYPES,
  ProjectionHelper,
} from "@/lib/projection/projectionUtils.ts";
import {
  DggsCompression,
  type TZarrDggsMetadata,
} from "@/lib/types/GlobeTypes.ts";

export type TIgeo7CellIds = BigUint64Array | BigInt64Array;

// The only orientation DGGAL offers, which is the one IGEO7 is defined with.
const ORIENTATION = { lon: 11.2, lat: 58.28252559, azimuth: 0 } as const;
const WGS84_INVERSE_FLATTENING = 298.257223563;

// A packed Z7 id: the base cell in 4 bits, then one octal digit per level.
// Digits 0-6 pick a child, the levels below the cell's own are filled with 7.
const ID_DIGITS = 20;
const ID_DIGIT_BITS = BigInt(3 * ID_DIGITS);

// 12 * 7^level has to stay a safe integer.
const MAX_LEVEL = 17;
const MAX_TRIANGLES_PER_CELL = 4;
// Cells drawn at most, at four triangles each. Larger grids are averaged to a
// coarser level.
// ponytail: one level for the whole grid. Load the cells in view at their own
// level, as Healpix.vue does, to show more detail when zoomed in.
const MAX_CELLS = 2_000_000;
// Values held in memory at most.
const MAX_VALUES = 100_000_000;

export function assertSupportedIgeo7(metadata: TZarrDggsMetadata) {
  const {
    dggs_vert0_lon: lon = ORIENTATION.lon,
    dggs_vert0_lat: lat = ORIENTATION.lat,
    dggs_vert0_azimuth: azimuth = ORIENTATION.azimuth,
    ellipsoid,
    refinement_level: level,
  } = metadata;
  if (
    Math.abs(lon - ORIENTATION.lon) > 1e-6 ||
    Math.abs(lat - ORIENTATION.lat) > 1e-6 ||
    Math.abs(azimuth - ORIENTATION.azimuth) > 1e-6
  ) {
    throw new Error("IGEO7 grids with a custom orientation are not supported.");
  }
  const inverseFlattening = Number(ellipsoid?.inverse_flattening);
  if (!(Math.abs(inverseFlattening - WGS84_INVERSE_FLATTENING) < 1e-3)) {
    throw new Error("IGEO7 grids are only supported on the WGS84 ellipsoid.");
  }
  if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL) {
    throw new Error(`IGEO7 refinement level ${level} is not supported.`);
  }
}

/** Position of a packed Z7 id among the `12 * 7^level` possible ids. */
function idToSlot(packedId: bigint, level: number) {
  const id = BigInt.asUintN(64, packedId);
  const digits = BigInt.asUintN(Number(ID_DIGIT_BITS), id)
    .toString(8)
    .padStart(ID_DIGITS, "0");
  const path = /^([0-6]*)7*$/.exec(digits)?.[1];
  if (path?.length !== level) {
    throw new Error(
      `0x${id.toString(16)} is not an IGEO7 cell of level ${level}.`
    );
  }
  return Number(id >> ID_DIGIT_BITS) * 7 ** level + parseInt(`0${path}`, 7);
}

/** DGGAL's text form of a Z7 id: two decimals, then one digit per level. */
function slotToTextId(slot: number, level: number) {
  const slotsPerBaseCell = 7 ** level;
  const baseCell = Math.floor(slot / slotsPerBaseCell);
  const path = (slot % slotsPerBaseCell).toString(7).padStart(level, "0");
  return String(baseCell).padStart(2, "0") + (level > 0 ? path : "");
}

/** Number of values that single ids (step 1) or first/last pairs (2) span. */
function countValues(ids: number[], step: number) {
  let count = 0;
  for (let at = 0; at < ids.length; at += step) {
    const length = ids[at + step - 1] - ids[at] + 1;
    if (!(length > 0)) {
      throw new Error("An IGEO7 cell id range ends before it starts.");
    }
    count += length;
  }
  if (count > MAX_VALUES) {
    throw new Error(
      `The IGEO7 grid has ${count} cells, more than the ${MAX_VALUES} that can be loaded.`
    );
  }
  return count;
}

type TIgeo7Cells = {
  slots: Float64Array;
  level: number;
  /** The cell each value along the cell dimension belongs to. */
  valueCells: Uint32Array;
};

/**
 * The cells to draw: those of the coordinate, or their ancestors when there
 * are too many. A `"ranges"` coordinate holds `first, last` pairs (both
 * included) that also count the ids missing around the twelve pentagons.
 */
export function getIgeo7Cells(
  cellIds: TIgeo7CellIds,
  level: number,
  compression: TZarrDggsMetadata["compression"]
): TIgeo7Cells {
  const isRanges = compression === DggsCompression.RANGES;
  if (!isRanges && compression === DggsCompression.COMPACTED) {
    throw new Error("Compacted IGEO7 cell ids are not supported.");
  }
  const ids = Array.from(cellIds as BigUint64Array, (id) =>
    idToSlot(id, level)
  );
  const step = isRanges ? 2 : 1;
  const count = countValues(ids, step);
  let levelsUp = 0;
  while (levelsUp < level && count / 7 ** levelsUp > MAX_CELLS) {
    levelsUp++;
  }
  const slotsPerCell = 7 ** levelsUp;
  const valueCells = new Uint32Array(count);
  const cellOfSlot = new Map<number, number>();
  let index = 0;
  let lastSlot = -1;
  let cell = -1;
  for (let at = 0; at < ids.length; at += step) {
    for (let value = ids[at]; value <= ids[at + step - 1]; value++) {
      const slot = Math.floor(value / slotsPerCell);
      if (slot !== lastSlot) {
        lastSlot = slot;
        cell = cellOfSlot.get(slot) ?? cellOfSlot.size;
        cellOfSlot.set(slot, cell);
      }
      valueCells[index++] = cell;
    }
  }
  return {
    slots: Float64Array.from(cellOfSlot.keys()),
    level: level - levelsUp,
    valueCells,
  };
}

/** The mean of the valid values of every cell, NaN where there are none. */
export function averageCells(
  data: Float32Array,
  valueCells: Uint32Array,
  cellCount: number
) {
  if (data.length !== valueCells.length) {
    throw new Error(
      `The grid has ${valueCells.length} cells but data has ${data.length} values.`
    );
  }
  const sums = new Float64Array(cellCount);
  const counts = new Uint32Array(cellCount);
  for (let index = 0; index < data.length; index++) {
    if (!Number.isNaN(data[index])) {
      sums[valueCells[index]] += data[index];
      counts[valueCells[index]]++;
    }
  }
  return Float32Array.from(sums, (sum, cell) => sum / counts[cell]);
}

/**
 * Every cell as a fan of triangles that all show the cell's value. Slots
 * without a cell keep a NaN position and get no triangles.
 */
export async function buildIgeo7Grid({
  slots,
  level,
  valueCells,
}: TIgeo7Cells): Promise<TTriangularGrid> {
  // Only loaded, with its WebAssembly module, when there is an IGEO7 grid.
  const { DGGAL } = await import("dggal");
  const dggrs = (await DGGAL.init()).createDGGRS("ISEA7H_Z7");
  const globe = new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, {
    lat: 0,
    lon: 0,
  });
  const toDegrees = 180 / Math.PI;
  const latitudes = new Float64Array(slots.length).fill(NaN);
  const longitudes = new Float64Array(slots.length).fill(NaN);
  const maxTriangles = slots.length * MAX_TRIANGLES_PER_CELL;
  const vertices = new Float32Array(maxTriangles * 9);
  const dataIndices = new Uint32Array(maxTriangles * 3);
  let triangle = 0;
  for (let cell = 0; cell < slots.length; cell++) {
    const zone = dggrs.getZoneFromTextID(slotToTextId(slots[cell], level));
    if (zone === DGGAL.nullZone) {
      continue;
    }
    const center = dggrs.getZoneWGS84Centroid(zone);
    latitudes[cell] = center.lat * toDegrees;
    longitudes[cell] = center.lon * toDegrees;
    const corners = dggrs
      .getZoneWGS84Vertices(zone)
      .map(({ lat, lon }) => globe.project(lat * toDegrees, lon * toDegrees));
    for (let corner = 2; corner < corners.length; corner++) {
      writeTriangle(
        vertices,
        triangle,
        corners[0],
        corners[corner - 1],
        corners[corner]
      );
      dataIndices.fill(cell, triangle * 3, triangle * 3 + 3);
      triangle++;
    }
  }
  return {
    vertices: vertices.subarray(0, triangle * 9),
    dataIndices: dataIndices.subarray(0, triangle * 3),
    latitudes,
    longitudes,
    level,
    valueCells,
  };
}
