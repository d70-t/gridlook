import * as zarr from "zarrita";

import type { TBounds, TDataSource } from "../types/GlobeTypes.ts";

export type TDataBounds = {
  min: number;
  max: number;
  fillValue: number;
  missingValue: number;
};

// `null` (e.g. xarray's `_FillValue: None`) means "not set". Number(null)
// would turn it into 0 and mask every exact zero, such as longitude 0.
function hasNonNullAttribute(attributes: zarr.Attributes, key: string) {
  return Object.hasOwn(attributes, key) && attributes[key] !== null;
}

/**
 * A `_FillValue` attribute as a number. xarray writes a float `_FillValue` on
 * Zarr v3 as base64 of a little-endian float64 (12 characters), e.g.
 * "AAAAAMD/38A=" for -32767; anything else goes through `Number`.
 */
// ponytail: only xarray's float encoding; its complex (list of two) and bytes
// forms still become NaN.
export function decodeFillValue(value: unknown) {
  if (typeof value === "string" && /^[A-Za-z0-9+/]{11}=$/.test(value)) {
    const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
    return new DataView(bytes.buffer).getFloat64(0, true);
  }
  return Number(value);
}

export function getMissingValue(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>
) {
  const attributes = datavar.attrs;
  if (hasNonNullAttribute(attributes, "missingValue")) {
    return new Float32Array([Number(attributes.missingValue)])[0];
  }
  if (hasNonNullAttribute(attributes, "missing_value")) {
    return new Float32Array([Number(attributes.missing_value)])[0];
  }
  return NaN;
}

/**
 * Retrieves the fill value from a Zarr array, normalizing across different
 * naming conventions ("fillValue", "fill_value", "_FillValue", "_fillvalue")
 * that various tools and conventions (Zarr v2, CF conventions, xarray, etc.)
 * may use to store it in the metadata attributes.
 */
export function getFillValue(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>
) {
  if (datavar.fillValue) {
    return datavar.fillValue as number;
  }
  const attributes = datavar.attrs;
  if (hasNonNullAttribute(attributes, "fillValue")) {
    return new Float32Array([Number(attributes.fillValue)])[0];
  }
  if (hasNonNullAttribute(attributes, "fill_value")) {
    return new Float32Array([Number(attributes.fill_value)])[0];
  }
  if (hasNonNullAttribute(attributes, "_FillValue")) {
    return new Float32Array([decodeFillValue(attributes._FillValue)])[0];
  }
  if (hasNonNullAttribute(attributes, "_fillvalue")) {
    return new Float32Array([Number(attributes._fillvalue)])[0];
  }
  // A fill value of 0 is falsy, so it is only taken once no attribute
  // names another fill value.
  if (datavar.fillValue === 0) {
    return 0;
  }
  return NaN;
}

function getAttributeNumber(
  attributes: zarr.Attributes | undefined,
  key: string,
  fallback: number
) {
  if (attributes && Object.hasOwn(attributes, key)) {
    return Number(attributes[key]);
  }
  return fallback;
}

function getAttributePair(
  attributes: zarr.Attributes,
  key: string
): [number, number] | undefined {
  const value = attributes[key];
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) {
    return undefined;
  }
  const pair = Array.from(value as ArrayLike<unknown>, Number);
  return pair.length === 2 ? [pair[0], pair[1]] : undefined;
}

function toBounds(
  low: number,
  high: number
): { low: number; high: number } | undefined {
  if (!Number.isFinite(low) || !Number.isFinite(high) || low === high) {
    return undefined;
  }
  return { low: Math.min(low, high), high: Math.max(low, high) };
}

/**
 * Colour range a variable's CF `actual_range` suggests. CF gives it in
 * unpacked units, so it is used as is. `valid_range` / `valid_min` and
 * `valid_max` are not used: they often hold the limits of the dtype rather
 * than a range worth looking at.
 */
export function getDefaultRangeFromAttributes(
  attributes?: zarr.Attributes
): { low: number; high: number } | undefined {
  if (!attributes) {
    return undefined;
  }
  const actualRange = getAttributePair(attributes, "actual_range");
  return actualRange ? toBounds(...actualRange) : undefined;
}

/**
 * Initial colour range of a variable: `default_range` from a JSON index, else
 * its CF `actual_range`. Read where the range is used, so it
 * works however the index was built (one level or several).
 */
export function getDefaultRange(
  datasource?: Pick<TDataSource, "default_range" | "attrs">
): TBounds | undefined {
  return (
    datasource?.default_range ??
    getDefaultRangeFromAttributes(datasource?.attrs)
  );
}

function getValidRanges(attributes?: zarr.Attributes): [number, number][] {
  const validRanges = attributes?.valid_ranges;
  if (!Array.isArray(validRanges)) {
    return [];
  }
  const ranges = Array.isArray(validRanges[0])
    ? (validRanges as ArrayLike<ArrayLike<unknown>>)
    : [validRanges as ArrayLike<unknown>];
  return Array.from(ranges, (range) => [Number(range[0]), Number(range[1])]);
}

function hasVariableAttributes(attributes?: zarr.Attributes) {
  return (
    attributes !== undefined &&
    (Object.hasOwn(attributes, "scale_factor") ||
      Object.hasOwn(attributes, "add_offset") ||
      Object.hasOwn(attributes, "valid_ranges"))
  );
}

export function decodeVariableDataInPlace(
  data: Float32Array<ArrayBufferLike>,
  attributes: zarr.Attributes | undefined,
  missingValue = NaN,
  fillValue = NaN
) {
  const scaleFactor = getAttributeNumber(attributes, "scale_factor", 1);
  const addOffset = getAttributeNumber(attributes, "add_offset", 0);
  const validRanges = getValidRanges(attributes);

  for (let i = 0; i < data.length; i++) {
    const value = data[i];
    const outsideValidRanges =
      validRanges.length > 0 &&
      !validRanges.some(([min, max]) => value >= min && value <= max);
    if (
      value === missingValue ||
      value === fillValue ||
      !Number.isFinite(value) ||
      outsideValidRanges
    ) {
      data[i] = NaN;
      continue;
    }
    data[i] = value * scaleFactor + addOffset;
  }
  return data;
}

export function decodeVariableChunkInPlace(
  data?: zarr.Chunk<zarr.DataType>,
  attributes?: zarr.Attributes
) {
  if (!data || !hasVariableAttributes(attributes)) {
    return;
  }
  const values = castDataVarToFloat32(data.data);
  decodeVariableDataInPlace(values, attributes);
  data.data = values;
}

function getFiniteBounds(data: Float32Array<ArrayBufferLike>) {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) {
      data[i] = NaN;
      continue;
    }
    if (v < min) {
      min = v;
    }
    if (v > max) {
      max = v;
    }
  }

  if (min === Number.POSITIVE_INFINITY) {
    min = NaN;
  }
  if (max === Number.NEGATIVE_INFINITY) {
    max = NaN;
  }
  return { min, max };
}

export function decodeVariableDataAndGetBounds(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  data: Float32Array<ArrayBufferLike>,
  missingValue = getMissingValue(datavar),
  fillValue = getFillValue(datavar)
): TDataBounds {
  decodeVariableDataInPlace(data, datavar.attrs, missingValue, fillValue);
  const { min, max } = getFiniteBounds(data);
  return { min, max, fillValue, missingValue };
}

/**
 * Gridlook cannot handle Float64 and integer types in textures, so cast to Float32
 */
export function castDataVarToFloat32(rawData: zarr.TypedArray<zarr.DataType>) {
  if (rawData instanceof Float32Array) {
    return rawData;
  }
  if (rawData instanceof BigInt64Array || rawData instanceof BigUint64Array) {
    return Float32Array.from(rawData, Number);
  }
  return Float32Array.from(rawData as ArrayLike<number>);
}
