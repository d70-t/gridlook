/** Find the nearest entry on a sorted axis in either order. Ties go to the later index. */
export function nearestIndex(
  values: ArrayLike<number>,
  target: number
): number {
  let lo = 0;
  let hi = values.length - 1;
  const ascending = values[0] <= values[hi];
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (ascending ? values[mid] < target : values[mid] > target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo > 0 &&
    Math.abs(values[lo - 1] - target) < Math.abs(values[lo] - target)
    ? lo - 1
    : lo;
}

/**
 * Smallest arc containing all values on a circle of the given period, e.g.
 * longitudes 170, 175 and -170 (period 360) give start 170 and span 20.
 * It is what remains outside the largest gap between neighbouring values;
 * on ties, the gap across the seam wins, then the first in sorted order.
 * Needs at least one value, all within one period.
 */
export function smallestEnclosingArc(values: number[], period: number) {
  const sorted = [...values].sort((a, b) => a - b);
  let largestGap = sorted[0] + period - sorted[sorted.length - 1];
  let start = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    if (gap > largestGap) {
      largestGap = gap;
      start = sorted[i];
    }
  }
  return { start, span: period - largestGap };
}

/** With no finite samples the bounds remain Infinity and -Infinity. */
export function finiteBounds(values: Float32Array) {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (Number.isFinite(value)) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return { min, max };
}
