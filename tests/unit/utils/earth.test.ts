import { expect, it } from "vitest";

import {
  geographicToUnitVector,
  isGlobalLongitudeAxis,
  nearestEquivalentLongitude,
  normalizeLongitude,
} from "@/utils/earth.ts";

it("detects global longitude axes in either order using the mean cell width", () => {
  expect(isGlobalLongitudeAxis([0, 90, 180, 270])).toBe(true);
  expect(isGlobalLongitudeAxis([270, 180, 90, 0])).toBe(true);
  expect(isGlobalLongitudeAxis([10, 20, 30])).toBe(false);
  expect(isGlobalLongitudeAxis([0, 179.75])).toBe(false);
  expect(isGlobalLongitudeAxis([0, 179.76])).toBe(true);
  expect(isGlobalLongitudeAxis([0])).toBe(false);
  expect(isGlobalLongitudeAxis([])).toBe(false);
});

it("unwraps to the nearest turn and prefers east only at a tie", () => {
  expect(nearestEquivalentLongitude(-179, 179)).toBe(181);
  expect(nearestEquivalentLongitude(179, -179)).toBe(-181);
  expect(nearestEquivalentLongitude(-530, 10)).toBe(190);
  expect(nearestEquivalentLongitude(550, 10)).toBe(190);
  const nearWest = -179.99999999999994;
  expect(nearestEquivalentLongitude(nearWest, 0)).toBe(nearWest);
});

it("writes geographic degrees into a new or supplied unit vector", () => {
  const target = geographicToUnitVector(0, 0);
  expect(target).toEqual({ x: 1, y: 0, z: 0 });

  expect(geographicToUnitVector(-30, 90, target)).toBe(target);
  expect(target.x).toBeCloseTo(0, 12);
  expect(target.y).toBeCloseTo(Math.sqrt(3) / 2, 12);
  expect(target.z).toBeCloseTo(-0.5, 12);
});

it("wraps longitude into one turn starting at the requested lower bound", () => {
  expect(normalizeLongitude(180)).toBe(-180);
  expect(normalizeLongitude(-721)).toBe(-1);
  expect(normalizeLongitude(-90, 0)).toBe(270);
  expect(normalizeLongitude(360, 0)).toBe(0);
  expect(normalizeLongitude(10, 12.5)).toBe(370);
  expect(normalizeLongitude(372.5, 12.5)).toBe(12.5);
});
