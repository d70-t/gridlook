import { degToRad } from "@/utils/angles.ts";
import { clamp } from "@/utils/math.ts";

export const CAMERA_VERTICAL_FOV_DEGREES = 7.5;

export function getGlobeMovementScale(distance: number) {
  // Below one globe radius of altitude, keep navigation proportional to height.
  return clamp(distance - 1, 0, 1);
}

export function getVisibleVerticalSpan(
  distance: number,
  fovDegrees = CAMERA_VERTICAL_FOV_DEGREES
) {
  const halfFovRadians = degToRad(fovDegrees / 2);
  return 2 * distance * Math.tan(halfFovRadians);
}

export function getCameraDistanceForVerticalSpan(
  span: number,
  fovDegrees = CAMERA_VERTICAL_FOV_DEGREES
) {
  const halfFovRadians = degToRad(fovDegrees / 2);
  return span / (2 * Math.tan(halfFovRadians));
}

/**
 * Camera distance (globe radii) at which the unit globe just fits the
 * viewport on both axes, with a 5 % margin — the globe's initial framing.
 */
export function getGlobeFitCameraDistance(
  aspect: number,
  fovDegrees = CAMERA_VERTICAL_FOV_DEGREES
) {
  const vHalfFov = degToRad(fovDegrees / 2);
  const hHalfFov = Math.atan(Math.tan(vHalfFov) * aspect);
  return 1.05 / Math.sin(Math.min(vHalfFov, hHalfFov));
}
