import { expect, it } from "vitest";

import {
  finiteBounds,
  nearestIndex,
  smallestEnclosingArc,
} from "@/utils/array.ts";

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

it("finds the smallest enclosing arc across the seam in degrees and Mercator units", () => {
  const longitudes = [-170, 175, 170];
  expect(smallestEnclosingArc(longitudes, 360)).toEqual({
    start: 170,
    span: 20,
  });
  expect(longitudes).toEqual([-170, 175, 170]);
  expect(smallestEnclosingArc([0.125, 0.875], 1)).toEqual({
    start: 0.875,
    span: 0.25,
  });
});

it("breaks equal gaps at the seam first, then in sorted order", () => {
  expect(smallestEnclosingArc([90, -90], 360)).toEqual({
    start: -90,
    span: 180,
  });
  expect(smallestEnclosingArc([150, 0, -150], 360)).toEqual({
    start: 0,
    span: 210,
  });
});

it("skips non-finite samples without rewriting them", () => {
  const values = new Float32Array([Infinity, -2, NaN, 4, -Infinity]);
  expect(finiteBounds(values)).toEqual({ min: -2, max: 4 });
  expect(values[0]).toBe(Infinity);
  expect(finiteBounds(new Float32Array([NaN, -Infinity]))).toEqual({
    min: Infinity,
    max: -Infinity,
  });
});
