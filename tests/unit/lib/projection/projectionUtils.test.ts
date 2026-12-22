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
