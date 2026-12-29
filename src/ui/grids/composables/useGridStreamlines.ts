import type * as THREE from "three";
import { onScopeDispose, type ComputedRef } from "vue";
import type * as zarr from "zarrita";

import { useStreamlineLayer } from "./useStreamlineLayer.ts";

import {
  currentLevel,
  STREAMLINES_NEED_WHOLE_LEVEL,
} from "@/lib/data/levels.ts";
import { loadVectorComponents } from "@/lib/data/streamlineData.ts";
import {
  IrregularVectorField,
  resolveVectorVariablePair,
  type TStreamlineVectorField,
  type TVectorFieldBuildOptions,
  type TVectorVariablePair,
} from "@/lib/data/vectorField.ts";
import {
  createVectorMagnitudeData,
  type TVectorMagnitudeData,
} from "@/lib/data/vectorMagnitude.ts";
import { ProjectionHelper } from "@/lib/projection/projectionUtils.ts";
import type { TDimensionSelection, TSources } from "@/lib/types/GlobeTypes.ts";
import { useGlobeControlStore } from "@/store/store.ts";
import { useLog } from "@/ui/common/useLog.ts";

type TDataVar = zarr.Array<zarr.DataType, zarr.AsyncReadable>;

type TCreateField = (
  uData: Float32Array,
  vData: Float32Array,
  buildOptions: TVectorFieldBuildOptions
) =>
  | TStreamlineVectorField
  | undefined
  | Promise<TStreamlineVectorField | undefined>;

/**
 * The slice on screen and how its cells are placed: by one lat/lon pair each,
 * or by a field the grid builds itself.
 */
export type TStreamlineContext = {
  dimensionNames: string[];
  indices: TDimensionSelection;
  spatialDimensionNames: string[];
} & (
  | { latitudes: Float32Array; longitudes: Float32Array }
  | { expectedDataLength: number; createField: TCreateField }
);

type TOptions = {
  getDatasources: () => TSources | undefined;
  getPreferredVariable: () => string;
  getDataVar: (
    varname: string,
    datasources: TSources
  ) => Promise<TDataVar | undefined>;
  getScene: () => THREE.Scene | undefined;
  redraw: () => void;
  projectionHelper: ComputedRef<ProjectionHelper>;
  onProjectionChange: (callback: () => void) => void;
  registerAnimationCallback: (
    callback: (deltaSeconds: number) => void
  ) => () => void;
  showMagnitude: (result: TVectorMagnitudeData) => void | Promise<void>;
  restoreScalar: () => Promise<boolean>;
  // Grids that load a large level by view: whether only a part is loaded.
  isPartialLevel?: () => boolean;
};

function fieldSource(context: TStreamlineContext) {
  if ("createField" in context) {
    return context;
  }
  const { latitudes, longitudes } = context;
  const createField: TCreateField = (uData, vData, buildOptions) =>
    IrregularVectorField.create(
      latitudes,
      longitudes,
      uData,
      vData,
      buildOptions
    );
  return { expectedDataLength: latitudes.length, createField };
}

/** Load, build, cache and cancel the streamlines of a grid's current slice. */
// eslint-disable-next-line max-lines-per-function
export function useGridStreamlines(options: TOptions) {
  const store = useGlobeControlStore();
  const { logError } = useLog();
  const layer = useStreamlineLayer(options);
  let currentContext: TStreamlineContext | undefined;
  let requestRevision = 0;
  let cachedMagnitude: TVectorMagnitudeData | undefined;
  // Only compared within one context: setContext drops the cache.
  let cachedRequestKey: string | undefined;

  function dropCache() {
    cachedMagnitude = undefined;
    cachedRequestKey = undefined;
  }

  function clear(incompatibility?: string) {
    dropCache();
    store.setStreamlineMagnitudeInfo(undefined);
    layer.clear(incompatibility);
  }

  function selectedPair(datasources: TSources) {
    return resolveVectorVariablePair(
      Object.keys(currentLevel(datasources)?.datasources ?? {}),
      options.getPreferredVariable(),
      store.streamlineSelection,
      store.isStreamlineLayerEnabled() ? store.streamlinePair : undefined
    );
  }

  /** Install new streamlines; undefined when unavailable or superseded. */
  // eslint-disable-next-line max-lines-per-function
  async function buildStreamlines(
    context: TStreamlineContext,
    datasources: TSources,
    pair: TVectorVariablePair,
    isCurrent: () => boolean
  ) {
    const { expectedDataLength, createField } = fieldSource(context);
    const components = await loadVectorComponents({
      pair,
      datasources,
      getDataVar: options.getDataVar,
      currentDimensionNames: context.dimensionNames,
      currentIndices: context.indices,
      spatialDimensionNames: context.spatialDimensionNames,
      expectedDataLength,
      selectedLevelIndex: store.streamlineLevelIndex,
    });
    if (!isCurrent()) {
      return undefined;
    }
    if (!components || components.incompatibility !== undefined) {
      store.setStreamlineLevelInfo(undefined);
      clear(components?.incompatibility);
      return undefined;
    }
    const { uData, vData, levelInfo, magnitudeInfo } = components;
    if (!(await layer.prepareField(isCurrent))) {
      return undefined;
    }
    const isBuilding = () => isCurrent() && store.isStreamlineLayerEnabled();
    const field = await createField(uData, vData, {
      isCancelled: () => !isBuilding(),
      onProgress: (progress) => {
        if (isBuilding()) {
          layer.setFieldProgress(progress);
        }
      },
    });
    // No field means cancelled: the layer on screen stays until replaced.
    if (!field || !isCurrent()) {
      return undefined;
    }
    store.setStreamlineLevelInfo(levelInfo);
    const magnitude =
      magnitudeInfo && components.canDeriveMagnitude
        ? createVectorMagnitudeData(uData, vData, magnitudeInfo)
        : undefined;
    const rendered = await layer.setField(field, pair, isCurrent, async () => {
      store.setStreamlineMagnitudeInfo(magnitudeInfo, Boolean(magnitude));
      if (store.streamlineMagnitudeDisplayed && magnitude) {
        await options.showMagnitude(magnitude);
      } else {
        await options.restoreScalar();
      }
    });
    return rendered && isCurrent() ? { magnitude } : undefined;
  }

  // eslint-disable-next-line max-lines-per-function
  async function refresh(reuseCached = false) {
    const revision = ++requestRevision;
    const isCurrent = () => revision === requestRevision;
    const context = currentContext;
    const datasources = options.getDatasources();
    if (!context) {
      return;
    }
    const pair = datasources && selectedPair(datasources);
    if (!datasources || !pair) {
      clear();
      return;
    }
    const key = JSON.stringify([pair.u, pair.v, store.streamlineLevelIndex]);
    if (reuseCached && key === cachedRequestKey && layer.showCached()) {
      if (store.streamlineMagnitudeDisplayed && cachedMagnitude) {
        await options.showMagnitude(cachedMagnitude);
      }
      return;
    }
    if (!store.isStreamlineLayerEnabled()) {
      if (key === cachedRequestKey) {
        store.setStreamlinePair(pair);
      } else {
        dropCache();
        store.setStreamlineMagnitudeInfo(undefined);
        layer.setAvailablePair(pair);
      }
      return;
    }
    if (options.isPartialLevel?.()) {
      // only a level picked by hand that is over the whole-level cap gets here
      clear(STREAMLINES_NEED_WHOLE_LEVEL);
      return;
    }
    layer.startLoading();
    try {
      const built = await buildStreamlines(
        context,
        datasources,
        pair,
        isCurrent
      );
      if (built) {
        cachedMagnitude = built.magnitude;
        cachedRequestKey = key;
      }
    } catch (error) {
      if (isCurrent()) {
        clear();
        logError(error, "Could not render vector streamlines");
      }
    }
  }

  /** Take over a new slice; undefined for one that cannot have streamlines. */
  async function setContext(context: TStreamlineContext | undefined) {
    currentContext = context;
    dropCache();
    if (!context) {
      requestRevision++;
      clear();
      return;
    }
    await refresh();
  }

  function suspend() {
    requestRevision++;
    store.streamlineLoading = false;
    store.streamlineProgress = undefined;
  }

  onScopeDispose(() => {
    currentContext = undefined;
    dropCache();
    suspend();
  });

  return { refresh, setContext, suspend };
}
