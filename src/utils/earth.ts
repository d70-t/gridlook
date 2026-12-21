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
