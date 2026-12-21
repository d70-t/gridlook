/** Wrap degrees to [-180, 180), including values several turns from zero. */
export function normalizeLongitude(lon: number) {
  return (((lon % 360) + 540) % 360) - 180;
}
