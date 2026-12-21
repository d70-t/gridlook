import { expect, it, vi } from "vitest";

import {
  computeBinTooltip,
  histogramHover,
} from "@/ui/overlays/controls/colorbarUtils.ts";
import {
  buildHistogramSummary,
  mergeHistogramSummaries,
  rebinHistogramSummary,
} from "@/utils/histogram.ts";

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: vi.fn(),
  onBeforeUnmount: vi.fn(),
  useSSRContext: () => ({}),
}));

it.each([0, -12, 42])(
  "centers constant data (%s) and preserves its count",
  (value) => {
    const summary = buildHistogramSummary(
      [value, value, NaN, Infinity],
      value,
      value
    );
    const merged = mergeHistogramSummaries([summary, summary], value, value);
    const bins = rebinHistogramSummary(merged, 50, value, value);
    expect(bins[25]).toBe(4);
    expect(bins.reduce((total, count) => total + count, 0)).toBe(4);
    expect(computeBinTooltip(25, bins, value, value)).toMatchObject({
      frequency: "100.00%",
      beyond: undefined,
    });
    expect(computeBinTooltip(25, bins, value, value).range).not.toContain("<");

    const wider = rebinHistogramSummary(summary, 10, value - 2, value + 8);
    expect(wider[2]).toBe(2);
  }
);

it("anchors the tooltip to the selected bin and excludes the right edge", () => {
  const hover = (x: number) => histogramHover(x, 120, 80, 50, [3, 1], 0, 10);
  expect(hover(119)).toBeNull();
  expect(hover(120)).toMatchObject({
    index: 0,
    x: 140,
    top: 50,
    frequency: "75.00%",
  });
  expect(hover(160)).toMatchObject({ index: 1, x: 180, frequency: "25.00%" });
  expect(hover(200)).toBeNull();
  expect(histogramHover(120, 120, 0, 50, [1], 0, 10)).toBeNull();
});

it("rejects a fractional position that rounds past the last bin", () => {
  // 0.29 < 0.03 + 0.26, but (0.29 - 0.03) / 0.26 rounds to 1.
  expect(histogramHover(0.29, 0.03, 0.26, 50, [3, 1], 0, 10)).toBeNull();
});

it("centers the tooltip for a constant histogram", () => {
  expect(histogramHover(199, 100, 100, 50, [0, 7, 0], 4, 4)).toMatchObject({
    index: 1,
    x: 150,
    frequency: "100.00%",
    beyond: undefined,
  });
});
