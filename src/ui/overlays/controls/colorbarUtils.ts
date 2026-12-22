// Shared utilities for ColorBar and DistributionPlot.

import { formatValue } from "@/utils/formatValue";
import { clamp } from "@/utils/math.ts";

export type TSelectionBounds = {
  boundsLow?: number;
  boundsHigh?: number;
  dataBoundsLow?: number;
  dataBoundsHigh?: number;
};

/** A press inside the selection can pan. The gradient uses its clipped handle positions. */
export function selectionPointerDown(
  clientX: number,
  { left, width }: Pick<DOMRect, "left" | "width">,
  { boundsLow, boundsHigh, dataBoundsLow, dataBoundsHigh }: TSelectionBounds,
  visibleFractions?: { low: number; high: number }
) {
  if (
    boundsLow === undefined ||
    boundsHigh === undefined ||
    dataBoundsLow === undefined ||
    dataBoundsHigh === undefined ||
    width <= 0 ||
    dataBoundsHigh <= dataBoundsLow
  ) {
    return;
  }
  const range = dataBoundsHigh - dataBoundsLow;
  const fraction = (clientX - left) / width;
  const low = visibleFractions?.low ?? (boundsLow - dataBoundsLow) / range;
  const high = visibleFractions?.high ?? (boundsHigh - dataBoundsLow) / range;
  const value = dataBoundsLow + fraction * range;
  if (fraction < low) {
    return {
      handle: "low" as const,
      value: clamp(value, dataBoundsLow, boundsHigh),
    };
  }
  if (fraction > high) {
    return {
      handle: "high" as const,
      value: Math.min(dataBoundsHigh, Math.max(boundsLow, value)),
    };
  }
  return { handle: null };
}

/** Round a value to the step implied by the data range. */
export function roundToDataPrecision(
  value: number,
  low: number | undefined,
  high: number | undefined
): number {
  if (low === undefined || high === undefined) {
    return value;
  }
  const range = Math.abs(Number(high) - Number(low));
  if (range === 0) {
    return value;
  }
  const decimals = Math.max(0, 2 - Math.floor(Math.log10(range)));
  return parseFloat(value.toFixed(decimals));
}

interface TBinTooltip {
  range: string;
  frequency: string;
  beyond?: string;
}

export function computeBinTooltip(
  binIndex: number,
  bins: number[],
  rangeLow: number,
  rangeHigh: number
): TBinTooltip {
  const numBins = bins.length;
  const binSize = (rangeHigh - rangeLow) / numBins;
  const binLow = rangeLow + binIndex * binSize;
  const binHigh = rangeLow + (binIndex + 1) * binSize;
  const total = bins.reduce((s, v) => s + v, 0);
  const pct = total > 0 ? ((bins[binIndex] / total) * 100).toFixed(2) : "0.00";

  let range: string;
  let beyond: string | undefined;
  if (rangeLow === rangeHigh) {
    range = `x = ${formatValue(rangeLow)}`;
  } else if (numBins === 1) {
    // Single bin: all values are clamped into this bin.
    range = "all values";
    beyond = "includes all values";
  } else if (binIndex === 0) {
    // First bin: includes all values below the lower range bound.
    range = `x < ${formatValue(binHigh)}`;
    beyond = `includes all values below ${formatValue(rangeLow)}`;
  } else if (binIndex === numBins - 1) {
    // Last bin: includes all values above the upper range bound.
    range = `${formatValue(binLow)} ≤ x`;
    beyond = `includes all values above ${formatValue(rangeHigh)}`;
  } else {
    // Interior bins: standard half-open interval.
    range = `${formatValue(binLow)} ≤ x < ${formatValue(binHigh)}`;
  }

  return {
    range,
    frequency: `${pct}%`,
    beyond,
  };
}

export function histogramHover(
  x: number,
  left: number,
  width: number,
  top: number,
  bins: number[],
  low: number,
  high: number
) {
  if (width <= 0 || x < left || x >= left + width || !bins.length) {
    return null;
  }
  const constant = low === high;
  const index = Math.floor((constant ? 0.5 : (x - left) / width) * bins.length);
  if (index < 0 || index >= bins.length) {
    return null;
  }
  return {
    ...computeBinTooltip(index, bins, low, high),
    index,
    x: left + (constant ? 0.5 : (index + 0.5) / bins.length) * width,
    top,
  };
}

export type THistogramTooltip = NonNullable<ReturnType<typeof histogramHover>>;

/**
 * Compute the value at a given percentile from a histogram array.
 * `bins` covers the range [min, max] uniformly.
 */
export function percentileFromBins(
  bins: ArrayLike<number>,
  min: number,
  max: number,
  percentile: number
): number {
  let total = 0;
  for (let i = 0; i < bins.length; i++) {
    total += bins[i];
  }
  if (total === 0) {
    return min;
  }
  const target = total * (percentile / 100);
  const binSize = (max - min) / bins.length;
  let cumulative = 0;
  for (let i = 0; i < bins.length; i++) {
    cumulative += bins[i];
    if (cumulative >= target) {
      const overshoot = cumulative - target;
      const fraction = 1 - overshoot / bins[i];
      return min + (i + fraction) * binSize;
    }
  }
  return max;
}
