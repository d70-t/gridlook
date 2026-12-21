import { expect, it } from "vitest";

import { ProjectionHelper } from "@/lib/projection/projectionUtils.ts";

it("wraps longitude into one turn starting at the requested lower bound", () => {
  const { normalizeLongitude } = ProjectionHelper;
  expect(normalizeLongitude(180)).toBe(-180);
  expect(normalizeLongitude(-721)).toBe(-1);
  expect(normalizeLongitude(-90, 0)).toBe(270);
  expect(normalizeLongitude(360, 0)).toBe(0);
  expect(normalizeLongitude(10, 12.5)).toBe(370);
  expect(normalizeLongitude(372.5, 12.5)).toBe(12.5);
});
