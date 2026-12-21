import * as zarr from "zarrita";

import type {
  TDimensionRange,
  TDimensionSelection,
} from "@/lib/types/GlobeTypes.ts";

/** Swap the last two axes of a C-ordered array, e.g. (lon, lat) to (lat, lon). */
export function transposeLastTwoDimensions(
  data: Float32Array,
  shape: number[]
) {
  const rows = shape.at(-2) ?? 1;
  const columns = shape.at(-1) ?? 1;
  const plane = rows * columns;
  const transposed = new Float32Array(data.length);
  for (let offset = 0; offset < data.length; offset += plane) {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        transposed[offset + column * rows + row] =
          data[offset + row * columns + column];
      }
    }
  }
  return transposed;
}

/**
 * Resolves a dimension index from the URL. Negative indices count back from
 * maxBound (-1 is the latest available index). The result is clamped to the
 * bounds.
 */
export function resolveDimensionIndex(
  index: number,
  minBound: number,
  maxBound: number
) {
  let startPos = index < 0 ? maxBound + 1 + index : index;
  if (startPos < minBound) {
    startPos = minBound;
  }
  if (startPos > maxBound) {
    startPos = maxBound;
  }
  return startPos;
}

function setDimensionStart(
  presetStarts: Record<string, string>,
  dimensionName: string,
  minBound: number,
  maxBound: number
) {
  if (
    Object.hasOwn(presetStarts, dimensionName) &&
    !isNaN(Number(presetStarts[dimensionName]))
  ) {
    return resolveDimensionIndex(
      Number(presetStarts[dimensionName]),
      minBound,
      maxBound
    );
  }
  return 0;
}

function setDimensionMinMaxBounds(
  presetMinBounds: Record<string, string>,
  presetMaxBounds: Record<string, string>,
  dimensionName: string,
  size: number
) {
  let minBound = 0;
  let maxBound = size - 1;
  if (
    Object.hasOwn(presetMinBounds, dimensionName) &&
    !isNaN(Number(presetMinBounds[dimensionName]))
  ) {
    minBound = Number(presetMinBounds[dimensionName]);
  }
  if (
    Object.hasOwn(presetMaxBounds, dimensionName) &&
    !isNaN(Number(presetMaxBounds[dimensionName]))
  ) {
    maxBound = Number(presetMaxBounds[dimensionName]);
  }
  return { minBound, maxBound };
}
/**
 * Creates an array of dimension range objects from a given zarray.
 *
 * The created array will have the same length as the shape of the zarray,
 * minus the last `lastToIgnore` elements. The last `lastToIgnore` elements are
 * ignored and replaced with null values. Null values are used to indicate that
 * all elements of the dimension should be loaded.
 *
 * For each dimension, the following properties are defined:
 * - name: the name of the dimension
 * - startPos: the starting position of the dimension, when loading the data for
 *   the first time
 * - minBound: the minimum bound of the dimension
 * - maxBound: the maximum bound of the dimension
 *
 * The starting position, minimum bound and maximum bound can be overridden
 * by providing preset values in the `presetStarts`, `presetMinBounds` and
 * `presetMaxBounds` objects, respectively. This is done via URL parameters
 *
 * FIXME: The dimensions catched by the lastToIgnore are those of which we
 * expect, that we need to load them completely in order to render the globe.
 * This is e.g. the case for lat and lon-dimensions of a regular grid.
 *
 * In all cases I encountered so far, these dimensions are placed at the end of
 * the dimensions array (hence the lastToIgnore). This is not according to the
 * CF standard, which would sort the dimensions by its size. This might be a
 * problem in the future.
 *
 * @param {zarr.Array<zarr.DataType, zarr.AsyncReadable>} datavar - the zarray to process
 * @param {Record<string, string>} presetStarts - optional preset starting positions
 * @param {Record<string, string>} presetMinBounds - optional preset minimum bounds
 * @param {Record<string, string>} presetMaxBounds - optional preset maximum bounds
 * @returns {TDimensionRange[]} an array of dimension range objects
 */
function createDimensionRanges(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  dimensionNames: string[] | undefined,
  presetStarts: Record<string, string>,
  presetMinBounds: Record<string, string>,
  presetMaxBounds: Record<string, string>,
  indicesToIgnore: number[]
) {
  const shape = datavar.shape;
  const dimensions = dimensionNames || [];
  const indices: TDimensionRange[] = shape.map((size, i) => {
    if (indicesToIgnore.includes(i)) {
      return null;
    }
    const dimensionName = dimensions[i];
    if (size === 1) {
      // Single element dimension
      return { name: dimensionName, startPos: 0, minBound: 0, maxBound: 0 };
    } else {
      const { minBound, maxBound } = setDimensionMinMaxBounds(
        presetMinBounds,
        presetMaxBounds,
        dimensionName,
        size
      );
      const startPos = setDimensionStart(
        presetStarts,
        dimensionName,
        minBound,
        maxBound
      );
      return {
        name: dimensionName,
        startPos,
        minBound,
        maxBound,
      };
    }
  });
  /*
   * IMPORTANT: presetStarts need to be reset outside of this function after use.
   * Otherwise, stale values might persist.
   */
  const keys = Object.keys(presetStarts);
  for (const key of keys) {
    delete presetStarts[key];
  }
  return indices;
}

function calculateIndices(
  dimensionRanges: NonNullable<TDimensionRange[]>,
  oldSliderValues: (number | null)[],
  oldDimRanges: TDimensionRange[] | undefined
) {
  const indices: TDimensionSelection = [];
  for (let i = 0; i < dimensionRanges.length; i++) {
    const dimension = dimensionRanges[i];
    const sliderValue = oldSliderValues[i];
    if (dimension === null) {
      indices.push(null);
    } else if (
      dimension?.name === oldDimRanges?.[i]?.name &&
      dimension?.maxBound === oldDimRanges?.[i]?.maxBound
    ) {
      indices.push(sliderValue);
    } else {
      indices.push(dimension.startPos);
    }
  }
  return indices;
}

export function buildDimensionRangesAndIndices(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  dimensionNames: string[] | undefined,
  presetStarts: Record<string, string>,
  presetMinBounds: Record<string, string>,
  presetMaxBounds: Record<string, string>,
  oldSliderValues: (number | null)[] | null,
  indicesToIgnore: number[],
  oldDimRanges: TDimensionRange[] | undefined
) {
  let dimensionRanges: TDimensionRange[] = [];
  dimensionRanges = createDimensionRanges(
    datavar,
    dimensionNames,
    presetStarts,
    presetMinBounds,
    presetMaxBounds,
    indicesToIgnore
  );
  let indices: TDimensionSelection = [];
  if (
    oldSliderValues === null ||
    // just a security measure, we should not reach this case
    // and expect oldSliderValues to have the same length as oldDimRanges
    oldSliderValues.length !== oldDimRanges?.length
  ) {
    // Initial loading
    indices = dimensionRanges.map((d) => {
      if (d === null) {
        return null;
      } else {
        return d.startPos;
      }
    });
  } else {
    indices = calculateIndices(dimensionRanges, oldSliderValues, oldDimRanges);
  }
  return {
    dimensionRanges,
    indices,
  };
}
