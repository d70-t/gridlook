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
