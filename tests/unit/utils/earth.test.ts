import { expect, it } from "vitest";

import { geographicToUnitVector, normalizeLongitude } from "@/utils/earth.ts";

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
