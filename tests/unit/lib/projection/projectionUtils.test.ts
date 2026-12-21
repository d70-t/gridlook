import { expect, it } from "vitest";

import {
  PROJECTION_TYPES,
  ProjectionHelper,
} from "@/lib/projection/projectionUtils.ts";

it("scales globe coordinates by radius and keeps projected points independent", () => {
  const globe = new ProjectionHelper(PROJECTION_TYPES.NEARSIDE_PERSPECTIVE, {
    lat: 0,
    lon: 0,
  });
  const first = globe.project(0, 0, 3);
  const [x, y, z] = globe.project(30, 45, 2);
  expect(first).toEqual([3, 0, 0]);
  expect(x).toBeCloseTo(Math.sqrt(1.5), 12);
  expect(y).toBeCloseTo(Math.sqrt(1.5), 12);
  expect(z).toBeCloseTo(1, 12);
});

it("wraps longitude into one turn starting at the requested lower bound", () => {
  const { normalizeLongitude } = ProjectionHelper;
  expect(normalizeLongitude(180)).toBe(-180);
  expect(normalizeLongitude(-721)).toBe(-1);
  expect(normalizeLongitude(-90, 0)).toBe(270);
  expect(normalizeLongitude(360, 0)).toBe(0);
  expect(normalizeLongitude(10, 12.5)).toBe(370);
  expect(normalizeLongitude(372.5, 12.5)).toBe(12.5);
});
