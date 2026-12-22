import type * as zarr from "zarrita";

import { useGridVariable } from "./useGridVariable.ts";
import type { useIrregularStreamlines } from "./useIrregularStreamlines.ts";
import type { useScalarFieldCache } from "./useScalarFieldCache.ts";

import { getIrregularLatLonData } from "@/lib/data/coordinateVariables.ts";
import {
  reconcileCoordinates,
  selectCoordinateTimeStep,
} from "@/lib/data/irregularGridHelpers.ts";
import {
  castDataVarToFloat32,
  decodeVariableDataAndGetBounds,
} from "@/lib/data/variableDecoding.ts";
import type { TSources } from "@/lib/types/GlobeTypes.ts";
import { useGlobeControlStore } from "@/store/store.ts";

type TIrregularCoordinates = {
  latitudes: Float32Array;
  longitudes: Float32Array;
  latitudeShape: number[];
  longitudeShape: number[];
};

export type TIrregularFrame = {
  coordinates: TIrregularCoordinates;
  data: Float32Array;
  hasMovingCoordinates: boolean;
  deferDisplay: boolean;
  isCurrent: () => boolean;
  fillValue: number;
  missingValue: number;
};

type TOptions = {
  getSources: () => TSources;
  scalarCache: Pick<
    ReturnType<typeof useScalarFieldCache>,
    "captureScalar" | "restoreScalar"
  >;
  streamlines: Pick<ReturnType<typeof useIrregularStreamlines>, "setContext">;
  prepareScalar: (frame: TIrregularFrame) => Promise<() => void>;
};

type TDataVar = zarr.Array<zarr.DataType, zarr.AsyncReadable>;

/** Point and Delaunay grids share the same slice and differ in how they draw it. */
// eslint-disable-next-line max-lines-per-function
export function useIrregularGridData(options: TOptions) {
  const { getSources, scalarCache, streamlines, prepareScalar } = options;
  const store = useGlobeControlStore();
  const { buildDimensions, fetchVariableData, getDimensionValues } =
    useGridVariable(getSources);
  let magnitudeCoordinates: TIrregularCoordinates | undefined;

  async function loadSlice(datavar: TDataVar, isCurrent: () => boolean) {
    const grid = await getIrregularLatLonData(
      store.varnameSelector,
      datavar,
      getSources()
    );
    if (!isCurrent()) {
      return;
    }
    const { dimensions, geographicDimensions, timeDimensions } = grid;
    const { dimensionRanges, indices } = buildDimensions(
      datavar,
      dimensions,
      geographicDimensions
    );
    store.requestedDimRanges = dimensionRanges;
    store.requestedSpatialRanges = null;

    const values = await fetchVariableData(indices);
    if (!isCurrent()) {
      return;
    }
    const data = castDataVarToFloat32(values);
    const { min, max, fillValue, missingValue } =
      decodeVariableDataAndGetBounds(datavar, data);
    return {
      ...selectCoordinateTimeStep(grid, dimensions, indices),
      context: {
        dimensionNames: dimensions,
        spatialDimensionNames: geographicDimensions.map((i) => dimensions[i]),
        indices,
      },
      hasMovingCoordinates: timeDimensions.length > 0,
      info: {
        attrs: datavar.attrs,
        dimRanges: dimensionRanges,
        bounds: { low: min, high: max },
      },
      scalar: { data, fillValue, missingValue, isCurrent },
    };
  }

  async function fetchAndRenderData(
    datavar: TDataVar,
    isCurrent: () => boolean,
    stageDisplay: boolean
  ) {
    const deferDisplay = store.isStreamlineLayerEnabled() || stageDisplay;
    const slice = await loadSlice(datavar, isCurrent);
    if (!slice || !isCurrent()) {
      return;
    }
    const { latitudes, longitudes, context, info, scalar } = slice;
    const coordinates = {
      latitudes: latitudes.data as Float32Array,
      longitudes: longitudes.data as Float32Array,
      latitudeShape: [...latitudes.shape],
      longitudeShape: [...longitudes.shape],
    };
    const render = await prepareScalar({
      ...scalar,
      coordinates,
      hasMovingCoordinates: slice.hasMovingCoordinates,
      deferDisplay,
    });
    if (!isCurrent()) {
      return;
    }
    const dimInfo = await getDimensionValues(info.dimRanges, context.indices);
    if (!isCurrent()) {
      return;
    }
    const samples = reconcileCoordinates(
      latitudes,
      longitudes,
      scalar.data.length
    );
    magnitudeCoordinates = coordinates;
    scalarCache.captureScalar({
      ...scalar,
      render,
      info: { ...info, dimInfo },
      indices: context.indices as number[],
    });
    await streamlines.setContext({ ...samples, ...context });
    if (isCurrent() && !store.streamlineMagnitudeDisplayed) {
      await scalarCache.restoreScalar();
    }
  }

  return {
    fetchAndRenderData,
    getMagnitudeCoordinates: () => magnitudeCoordinates,
  };
}
