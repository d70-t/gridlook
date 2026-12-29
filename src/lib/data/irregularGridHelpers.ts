import * as zarr from "zarrita";

import type { TDimensionSelection } from "@/lib/types/GlobeTypes.ts";

/** Expand two axes in storage order, with the column varying fastest. */
function expandAxes(rows: Float32Array, columns: Float32Array) {
  const rowValues = new Float32Array(rows.length * columns.length);
  const columnValues = new Float32Array(rowValues.length);
  for (let i = 0; i < rows.length; i++) {
    const start = i * columns.length;
    rowValues.fill(rows[i], start, start + columns.length);
    columnValues.set(columns, start);
  }
  return [rowValues, columnValues] as const;
}

export function expandLonMajorCells(lat: Float32Array, lon: Float32Array) {
  const [longitudes, latitudes] = expandAxes(lon, lat);
  return { latitudes, longitudes };
}

/** Keep paired coordinates (including flattened grids) or expand separate axes. */
export function reconcileCoordinateArrays(
  lat: Float32Array,
  lon: Float32Array,
  dataLength: number
) {
  if (lat.length === dataLength && lon.length === dataLength) {
    return { latitudes: lat, longitudes: lon };
  }
  if (lat.length * lon.length !== dataLength) {
    throw new Error(
      `Cannot reconcile coordinates with data: lat has ${lat.length} values, ` +
        `lon has ${lon.length} values, but data has ${dataLength} points. ` +
        `Expected either matching lengths or lat×lon=${dataLength}.`
    );
  }
  const [latitudes, longitudes] = expandAxes(lat, lon);
  return { latitudes, longitudes };
}

/** Selected index of each named dimension, e.g. { time: 3 }. */
function getDimensionIndices(
  names: string[],
  dimensions: string[],
  indices: TDimensionSelection
): Record<string, number> {
  return Object.fromEntries(
    names.map((name) => [name, indices[dimensions.indexOf(name)] as number])
  );
}

/**
 * Fix some dimensions of a C-ordered chunk to single indices, e.g. the time
 * step of latitude(time, ny). Dimensions not in `fixedIndices` are kept.
 */
export function selectChunkIndices(
  chunk: zarr.Chunk<zarr.DataType>,
  dimensionNames: string[],
  fixedIndices: Record<string, number>
): zarr.Chunk<zarr.DataType> {
  // Also covers coordinates without dimension names.
  if (Object.keys(fixedIndices).length === 0) {
    return chunk;
  }
  const kept: number[] = [];
  let offset = 0;
  for (let i = 0; i < dimensionNames.length; i++) {
    if (dimensionNames[i] in fixedIndices) {
      offset += fixedIndices[dimensionNames[i]] * chunk.stride[i];
    } else {
      kept.push(i);
    }
  }
  if (kept.length === dimensionNames.length) {
    return chunk;
  }
  const shape = kept.map((i) => chunk.shape[i]);
  const source = chunk.data as Float32Array;
  let size = 1;
  for (const length of shape) {
    size *= length;
  }
  const data = new Float32Array(size);
  for (let index = 0; index < size; index++) {
    let remainder = index;
    let sourceIndex = offset;
    for (let k = kept.length - 1; k >= 0; k--) {
      sourceIndex += (remainder % shape[k]) * chunk.stride[kept[k]];
      remainder = Math.floor(remainder / shape[k]);
    }
    data[index] = source[sourceIndex];
  }
  const stride = new Array<number>(shape.length);
  let strideValue = 1;
  for (let k = shape.length - 1; k >= 0; k--) {
    stride[k] = strideValue;
    strideValue *= shape[k];
  }
  return { data, shape, stride } as zarr.Chunk<zarr.DataType>;
}

/**
 * Slice lat/lon that move over time (e.g. latitude(time, ny)) at the time
 * step selected for the data variable.
 */
export function selectCoordinateTimeStep(
  coordinates: {
    latitudes: zarr.Chunk<zarr.DataType>;
    longitudes: zarr.Chunk<zarr.DataType> | null;
    latitudesAttrs: zarr.Attributes;
    longitudesAttrs: zarr.Attributes | null;
    timeDimensions: string[];
  },
  dimensions: string[],
  indices: TDimensionSelection
) {
  const timeIndices = getDimensionIndices(
    coordinates.timeDimensions,
    dimensions,
    indices
  );
  return {
    latitudes: selectChunkIndices(
      coordinates.latitudes,
      coordinates.latitudesAttrs.dimensionNames as string[],
      timeIndices
    ),
    longitudes: selectChunkIndices(
      coordinates.longitudes!,
      coordinates.longitudesAttrs!.dimensionNames as string[],
      timeIndices
    ),
  };
}
