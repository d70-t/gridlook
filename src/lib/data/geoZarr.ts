import {
  GeoProjAttrsSchema,
  SpatialAttrsSchema,
} from "@developmentseed/geozarr";

/**
 * True when `attrs` carry the GeoZarr `spatial` and `proj` conventions
 * (`spatial:dimensions` with `proj:code`, `proj:wkt2` or `proj:projjson`).
 */
export function isGeoZarrAttrs(attrs: Record<string, unknown>) {
  return (
    SpatialAttrsSchema.safeParse(attrs).success &&
    GeoProjAttrsSchema.safeParse(attrs).success
  );
}

/**
 * The projected y and x dimension names of a GeoZarr array: the last two
 * entries of `spatial:dimensions`, which lists Y before X. Null without the
 * convention.
 */
export function geoZarrXYNames(attrs: Record<string, unknown>) {
  const spatial = SpatialAttrsSchema.safeParse(attrs);
  if (!spatial.success) {
    return null;
  }
  const [yName, xName] = spatial.data["spatial:dimensions"].slice(-2);
  return { xName, yName };
}

/**
 * The cell-centre x and y axes of an array of `shape` (trailing dimensions
 * y, x) from its `spatial:transform` `[a, b, c, d, e, f]`: x = a·col + c,
 * y = e·row + f. Null without an axis-aligned transform.
 */
export function geoZarrAxes(
  attrs: Record<string, unknown>,
  shape: readonly number[]
): { x: Float32Array; y: Float32Array } | null {
  const spatial = SpatialAttrsSchema.safeParse(attrs);
  if (!spatial.success || shape.length < 2) {
    return null;
  }
  const transform = spatial.data["spatial:transform"];
  if (!transform) {
    return null;
  }
  const [a, b, c, d, e, f] = transform;
  if (b !== 0 || d !== 0) {
    // ponytail: a rotated or sheared transform has no separable axes; such
    // grids need 2-D coordinates (curvilinear).
    return null;
  }
  // `pixel` registration (the default) places the value at the cell centre.
  const offset = spatial.data["spatial:registration"] === "node" ? 0 : 0.5;
  const [height, width] = shape.slice(-2);
  return {
    x: Float32Array.from({ length: width }, (_, i) => a * (i + offset) + c),
    y: Float32Array.from({ length: height }, (_, j) => e * (j + offset) + f),
  };
}
