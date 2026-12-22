import { degToRad } from "./angles.ts";

// IUGG mean Earth radius for the spherical Earth model.
export const EARTH_RADIUS_METERS = 6_371_008.8;
export const METERS_PER_DEGREE = (Math.PI / 180) * EARTH_RADIUS_METERS;

export type TUnitVector = {
  x: number;
  y: number;
  z: number;
};

/** Convert degrees to a unit vector with the north pole on the positive z-axis. */
export function geographicToUnitVector(
  latitude: number,
  longitude: number,
  target: TUnitVector = { x: 0, y: 0, z: 0 }
): TUnitVector {
  const lat = degToRad(latitude);
  const lon = degToRad(longitude);
  const cosLat = Math.cos(lat);
  target.x = cosLat * Math.cos(lon);
  target.y = cosLat * Math.sin(lon);
  target.z = Math.sin(lat);
  return target;
}

/**
 * Wrap degrees to [start, start + 360), defaulting to [-180, 180).
 * Avoid passing this function directly to `map` or `Array.from` because the
 * element index becomes `start`. Use `(lon) => normalizeLongitude(lon)`.
 */
export function normalizeLongitude(lon: number, start = -180): number {
  return ((((lon - start) % 360) + 360) % 360) + start;
}

/** Shift by whole turns to the longitude nearest the reference, choosing east on ties. */
export function nearestEquivalentLongitude(
  longitude: number,
  reference: number
) {
  return longitude + 360 * Math.round((reference - longitude) / 360);
}

/** Whether unwrapped cell centres in either order cover the globe, including one cell width. */
export function isGlobalLongitudeAxis(longitudes: ArrayLike<number>): boolean {
  const count = longitudes.length;
  if (count < 2) {
    return false;
  }
  const span = Math.abs(longitudes[count - 1] - longitudes[0]);
  return span + span / (count - 1) > 359.5;
}
