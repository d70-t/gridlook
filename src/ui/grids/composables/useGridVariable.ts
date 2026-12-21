import type * as zarr from "zarrita";

import { fetchDimensionDetails } from "@/lib/data/dimensionData.ts";
import { buildDimensionRangesAndIndices } from "@/lib/data/dimensionHandling.ts";
import { ZarrDataManager } from "@/lib/data/ZarrDataManager.ts";
import { getGridVariableData } from "@/lib/grids/gridDataWorkerClient.ts";
import type {
  TDimensionRange,
  TDimensionSelection,
  TSources,
} from "@/lib/types/GlobeTypes.ts";
import { useUrlParameterStore } from "@/store/paramStore.ts";
import { useGlobeControlStore } from "@/store/store.ts";

/** Shared dimension handling and data access for the selected grid variable. */
export function useGridVariable(getSources: () => TSources) {
  const store = useGlobeControlStore();
  const params = useUrlParameterStore();
  const getVarname = () => store.varnameSelector;

  return {
    getDimensionNames: (sources = getSources(), variable = getVarname()) =>
      ZarrDataManager.getDimensionNames(sources, variable),

    buildDimensions: (
      datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
      names: string[],
      spatialDimensions: number[]
    ) =>
      buildDimensionRangesAndIndices(
        datavar,
        names,
        params.paramDimIndices,
        params.paramDimMinBounds,
        params.paramDimMaxBounds,
        store.dimSlidersValues.length ? store.dimSlidersValues : null,
        spatialDimensions,
        store.varinfo?.dimRanges
      ),

    getDimensionValues: (
      ranges: TDimensionRange[],
      indices: TDimensionSelection
    ) => fetchDimensionDetails(getVarname(), getSources(), ranges, indices),

    fetchVariableData: (
      selection: TDimensionSelection,
      sources = getSources(),
      variable = getVarname()
    ) =>
      getGridVariableData({
        source: ZarrDataManager.getDatasetSource(sources, variable),
        variable,
        format: sources.zarr_format,
        selection,
      }),

    openRgbVariable: (variable: string) => {
      const sources = getSources();
      return ZarrDataManager.getVariableInfo(
        ZarrDataManager.getDatasetSource(sources, getVarname()),
        variable,
        sources.zarr_format
      );
    },
  };
}
