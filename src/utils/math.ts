export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/** Reset non-finite input to zero before applying the bounds. */
export function clampFiniteOrZero(value: number, min: number, max: number) {
  return clamp(Number.isFinite(value) ? value : 0, min, max);
}
