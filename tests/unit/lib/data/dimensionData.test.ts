import { expect, it, vi } from "vitest";

import { fetchDimensionDetails } from "@/lib/data/dimensionData.ts";
import { ZarrDataManager } from "@/lib/data/ZarrDataManager.ts";
import {
  ZARR_FORMAT,
  type TDataVar,
  type TSources,
} from "@/lib/types/GlobeTypes.ts";

vi.mock("@/lib/data/ZarrDataManager.ts", () => ({
  ZarrDataManager: {
    getVariableDataFromArray: vi.fn(),
    getVariableInfo: vi.fn(),
    resolveVariablePath: vi.fn((_variable: string, name: string) => name),
  },
}));

it.each([
  ["time", "months"],
  ["time", "days since 2000-01-01"],
  ["time_counter", "seconds since 1870-01-01 00:00:00"],
])(
  "reads %s once and keeps raw selections with units %s",
  async (name, units) => {
    vi.clearAllMocks();
    vi.mocked(ZarrDataManager.getVariableDataFromArray).mockResolvedValue({
      data: new Int16Array([1, 2, 3]),
      shape: [3],
      stride: [1],
    });
    vi.mocked(ZarrDataManager.getVariableInfo).mockResolvedValue({
      attrs: { units },
    } as unknown as TDataVar);
    const source = { store: "times", dataset: "" };
    const datasources = {
      ["zarr_format"]: ZARR_FORMAT.V2,
      levels: [
        {
          grid: source,
          time: source,
          datasources: { tem: { store: "fields", dataset: "" } },
        },
      ],
    } satisfies TSources;

    const select = (index: number) =>
      fetchDimensionDetails(
        "tem",
        datasources,
        [{ name, startPos: 0, minBound: 0, maxBound: 2 }],
        [index]
      );
    const [[first], [second]] = await Promise.all([select(0), select(1)]);

    expect(ZarrDataManager.getVariableInfo).toHaveBeenCalledTimes(1);
    expect(ZarrDataManager.getVariableInfo).toHaveBeenCalledWith(
      name === "time" ? source : datasources.levels[0].datasources.tem,
      name,
      ZARR_FORMAT.V2
    );
    expect(ZarrDataManager.getVariableDataFromArray).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ current: 1, units });
    expect(second).toMatchObject({ current: 2, units });
  }
);
