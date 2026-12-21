import { expect, it } from "vitest";

import { nearestIndex } from "@/utils/array.ts";

it("finds the nearest index in either order and picks the later index at midpoints", () => {
  const axis = new Float32Array([0, 10, 30]);
  expect(nearestIndex(axis, 12)).toBe(1);
  expect(nearestIndex(axis, 20)).toBe(2);
  expect(nearestIndex(axis, 40)).toBe(2);

  axis.reverse();
  expect(nearestIndex(axis, 12)).toBe(1);
  expect(nearestIndex(axis, 20)).toBe(1);
  expect(nearestIndex(axis, -1)).toBe(2);
});
