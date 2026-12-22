import { expect, it } from "vitest";

import { clamp, clampFiniteOrZero } from "@/utils/math.ts";

it("keeps values within the inclusive bounds", () => {
  for (const limit of [clamp, clampFiniteOrZero]) {
    expect(limit(-91, -90, 90)).toBe(-90);
    expect(limit(45, -90, 90)).toBe(45);
    expect(limit(90, -90, 90)).toBe(90);
    expect(limit(91, -90, 90)).toBe(90);
  }
});

it("only resets non-finite input when requested", () => {
  expect(clamp(NaN, -90, 90)).toBeNaN();
  expect(clamp(-Infinity, -90, 90)).toBe(-90);
  expect(clamp(Infinity, -90, 90)).toBe(90);
  for (const value of [NaN, -Infinity, Infinity]) {
    expect(clampFiniteOrZero(value, -90, 90)).toBe(0);
    expect(clampFiniteOrZero(value, 1, 10)).toBe(1);
  }
});
