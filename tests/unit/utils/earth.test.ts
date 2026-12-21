import { expect, it } from "vitest";

import { geographicToUnitVector } from "@/utils/earth.ts";

it("writes geographic degrees into a new or supplied unit vector", () => {
  const target = geographicToUnitVector(0, 0);
  expect(target).toEqual({ x: 1, y: 0, z: 0 });

  expect(geographicToUnitVector(-30, 90, target)).toBe(target);
  expect(target.x).toBeCloseTo(0, 12);
  expect(target.y).toBeCloseTo(Math.sqrt(3) / 2, 12);
  expect(target.z).toBeCloseTo(-0.5, 12);
});
