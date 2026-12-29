import { expect, it } from "vitest";

import { computeRelativeSpacing } from "@/lib/grids/irregularSpacing.ts";

type TPoint = [lat: number, lon: number];

function relativeSpacingOf(points: TPoint[]) {
  return computeRelativeSpacing(
    {
      latitudes: Float32Array.from(points, ([lat]) => lat),
      longitudes: Float32Array.from(points, ([, lon]) => lon),
      latitudeShape: [points.length],
      longitudeShape: [points.length],
    },
    points.length
  );
}

/** Points on a square of the given spacing in degrees. */
function lattice(lat: number, lon: number, size: number, spacing: number) {
  return Array.from({ length: size * size }, (_, index): TPoint => [
    lat + Math.floor(index / size) * spacing,
    lon + (index % size) * spacing,
  ]);
}

function isInner(index: number, size: number) {
  const row = Math.floor(index / size);
  const column = index % size;
  return row > 1 && row < size - 2 && column > 1 && column < size - 2;
}

it("gives every point its own spacing next to a denser region", () => {
  // The dense square lies between sparse points, and has most of the points
  // but little of the area.
  const sparse = lattice(-20, 0, 40, 1).filter(
    ([lat, lon]) => lat < -5 || lat > 5 || lon < 10 || lon > 20
  );
  const dense = lattice(-4.5, 10.5, 91, 0.1);
  const spacing = relativeSpacingOf([...sparse, ...dense]);

  for (let index = 0; index < sparse.length; index++) {
    expect(spacing[index]).toBeGreaterThan(0.6);
  }
  for (let index = 0; index < dense.length; index++) {
    if (isInner(index, 91)) {
      expect(spacing[sparse.length + index]).toBeCloseTo(0.1, 1);
    }
  }
});

it("matches a search through all points, across the date line and a pole", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = Array.from({ length: 1500 }, (_, index): TPoint =>
    index % 2
      ? [80 + random() * 10, random() * 360]
      : [random() * 4, (index % 4 ? 178 : -180) + random() * 2]
  );
  const vectors = points.map(([lat, lon]) => {
    const [phi, lambda] = [Math.fround(lat), Math.fround(lon)].map(
      (degrees) => (degrees * Math.PI) / 180
    );
    return [
      Math.cos(phi) * Math.cos(lambda),
      Math.cos(phi) * Math.sin(lambda),
      Math.sin(phi),
    ];
  });
  const expected = vectors.map(
    (a) =>
      vectors
        .map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))
        .sort((x, y) => x - y)[4]
  );
  const spacing = relativeSpacingOf(points);
  // All points have the same factor. The densest one is not capped at 1.
  const densest = expected.indexOf([...expected].sort((x, y) => x - y)[0]);
  const factor = spacing[densest] / expected[densest];
  for (let index = 0; index < points.length; index++) {
    expect(spacing[index]).toBeCloseTo(
      Math.min(1, factor * expected[index]),
      4
    );
  }
});

it("treats points without neighbours or a position as sparse", () => {
  expect(relativeSpacingOf([])).toEqual(new Float32Array([]));
  expect(relativeSpacingOf([[10, 20]])).toEqual(new Float32Array([1]));
  // observations repeated at one station
  expect([...relativeSpacingOf(Array(200).fill([10, 20]))]).toEqual(
    Array(200).fill(1)
  );
  const spacing = relativeSpacingOf([...lattice(0, 0, 20, 1), [NaN, NaN]]);
  expect(spacing.every(Number.isFinite)).toBe(true);
  expect(spacing[400]).toBe(1);
});
