<script lang="ts" setup>
import "@/utils/disposablePolyfill.ts";

import * as healpixGeo from "healpix-geo";
import { storeToRefs } from "pinia";
import * as THREE from "three";
import { onBeforeMount, onBeforeUnmount, ref } from "vue";
import * as zarr from "zarrita";

import {
  useGridHoverLookup,
  type TGridHoverLookupResult,
} from "./composables/gridHoverUtils.ts";
import { useGridDataLoader } from "./composables/useGridDataLoader.ts";
import {
  getRgbChannelReads,
  useRgbLayer,
  type TRgbBatch,
  type TRgbChannelRead,
  type TRgbRequest,
} from "./composables/useRgbLayer.ts";
import { useScalarFieldCache } from "./composables/useScalarFieldCache.ts";
import { useSharedGridLogic } from "./composables/useSharedGridLogic.ts";
import { useStreamlineLayer } from "./composables/useStreamlineLayer.ts";
import { useVolume } from "./composables/useVolume.ts";

import { buildDimensionRangesAndIndices } from "@/lib/data/dimensionHandling.ts";
import {
  coarsestLevel,
  coarsestLevelOf,
  currentLevel,
  DEFAULT_MAX_LEVEL_CELLS,
  DEFAULT_MAX_VIEW_CELLS,
  levelRangeOrigin,
  STREAMLINES_NEED_WHOLE_LEVEL,
  variableOnLevel,
} from "@/lib/data/levels.ts";
import { interleaveRgba, mergeRgbBounds } from "@/lib/data/rgbComposite.ts";
import { loadVectorComponents } from "@/lib/data/streamlineData.ts";
import {
  castDataVarToFloat32,
  decodeVariableDataAndGetBounds,
  getFillValue,
  getMissingValue,
} from "@/lib/data/variableDecoding.ts";
import {
  RegularVectorField,
  resolveVectorVariablePair,
} from "@/lib/data/vectorField.ts";
import {
  createVectorMagnitudeData,
  type TVectorMagnitudeData,
} from "@/lib/data/vectorMagnitude.ts";
import { ZarrDataManager } from "@/lib/data/ZarrDataManager.ts";
import {
  createCompactedCells,
  createRangeCells,
} from "@/lib/grids/compactedCells.ts";
import {
  getGridVariableData,
  terminateGridDataWorker,
} from "@/lib/grids/gridDataWorkerClient.ts";
import {
  HEALPIX_NUMCHUNKS,
  buildHealpixRegionCoordinates,
  buildHealpixTexture,
  decodeHealpixFaceXY,
  getHealpixFaceDataRect,
  getHealpixFaceRange,
  healpixCellCoordinateNames,
  type THealpixDataRect,
} from "@/lib/grids/healpixCalculations.ts";
import {
  healpixBlockLevel,
  healpixBlockRanges,
  healpixNeededBlocks,
  healpixViewBlocks,
} from "@/lib/grids/healpixWindow.ts";
import {
  buildHealpixFace,
  terminateHealpixWorker,
} from "@/lib/grids/healpixWorkerClient.ts";
import type { THealpixBatch } from "@/lib/grids/healpixWorkerProtocol.ts";
import { createSortedCells } from "@/lib/grids/sortedCells.ts";
import {
  createMixedLevelLookup,
  mixedLevelScheme,
  toZuniqIds,
  type TMixedScheme,
} from "@/lib/grids/zuniqCells.ts";
import {
  createTriangleWrapProjectionGeometry,
  createWrappedProjectionMesh,
  setupProjectionGeometryWrap,
  updateProjectionMeshes,
} from "@/lib/projection/projectionEdgeQuality.ts";
import { ProjectionHelper } from "@/lib/projection/projectionUtils.ts";
import {
  BACKDROP_RENDER_ORDER,
  backdropMaterial,
  getColormapScaleOffset,
  levelMaterial,
  makeGpuProjectedTextureMaterial,
} from "@/lib/shaders/gridShaders.ts";
import {
  DggsCompression,
  type TDimensionRange,
  type TSources,
  type TZarrDggsMetadata,
} from "@/lib/types/GlobeTypes.ts";
import { VOLUME_GRID_TYPES } from "@/lib/volume/volumeGrid.ts";
import { useUrlParameterStore } from "@/store/paramStore.ts";
import {
  HOVERED_GRID_POINT_STATUS,
  useGlobeControlStore,
} from "@/store/store.ts";
import { useLog } from "@/ui/common/useLog.ts";
import type { THistogramSummary } from "@/utils/histogram.ts";

const props = defineProps<{
  datasources?: TSources;
}>();

// By convention, HEALPIX uses -1.6375e+30 to mark invalid or unseen pixels.
const HEALPIX_UNSEEN = new Float32Array([-1.6375e30])[0];

function getHealpixMissingAndFillValues(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>
) {
  const missingValue = getMissingValue(datavar);
  const fillValue = getFillValue(datavar);
  if (Number.isNaN(missingValue)) {
    return { missingValue: HEALPIX_UNSEEN, fillValue };
  }
  if (Number.isNaN(fillValue)) {
    return { missingValue, fillValue: HEALPIX_UNSEEN };
  }
  return { missingValue, fillValue };
}

const store = useGlobeControlStore();
const { logError } = useLog();
const { varnameSelector, colormap, invertColormap, dimSlidersValues, varinfo } =
  storeToRefs(store);

const urlParameterStore = useUrlParameterStore();
const { paramDimIndices, paramDimMinBounds, paramDimMaxBounds } =
  storeToRefs(urlParameterStore);

const {
  getScene,
  getRenderer,
  redraw,
  makeSnapshot,
  toggleRotate,
  applyCameraPreset,
  fitCameraToDataset,
  getDataVar,
  fetchDimensionDetails,
  updateColormap,
  updateHistogram,
  projectionHelper,
  isSceneInMotion,
  onProjectionChange,
  onMotionStateChange,
  onColormapChange,
  registerAnimationCallback,
  canvas,
  box,
  hoveredGeoPoint,
} = useSharedGridLogic();

const { setHoverLookup, clearHoverLookup } =
  useGridHoverLookup(hoveredGeoPoint);

const selectedDimensionNames = ref<string[]>([]);

const healpixGrid = ref<healpixGeo.Grid | null>(null);
const gridPrepared = ref<boolean>(false);

type TStreamlineContext = {
  indices: (number | null | zarr.Slice)[];
  grid: healpixGeo.Grid;
  cellCoord?: number[];
};

let lastStreamlineContext: TStreamlineContext | undefined;
let lastDatavar: zarr.Array<zarr.DataType, zarr.AsyncReadable> | undefined;
let streamlineRequestRevision = 0;
let cachedMagnitude: TVectorMagnitudeData | undefined;
let cachedStreamlineKey: string | undefined;

let disposed = false;

// A view window reaches this fraction of the view's size past every edge.
const VIEW_WINDOW_MARGIN = 0.5;
// The level as stored: how many cells, and whether it can be loaded by view
// (nested, and either dense or with an ascending `cell` coordinate).
let levelCellCount = 0;
let levelWindowable = false;
// How the stored cells are found by id: searched in a `cell` coordinate, or
// by arithmetic on a compressed one.
type TCellIndex = Pick<
  ReturnType<typeof createSortedCells>,
  "lowerBound" | "slice" | "isAscending"
>;
let sortedCells: TCellIndex | undefined;
// The coordinate reader of a sparse level, kept while the level stays the
// same so that its chunks are read once.
let cellsReader:
  { key: string; cells: ReturnType<typeof createSortedCells> } | undefined;
// The blocks loaded of a level too large to load whole; undefined when the
// whole level is loaded.
let loadedBlocks: number[] | undefined;

// Cells of mixed levels (`refinement_level: null` with zuniq or nuniq ids): the
// ids as zuniq, and where a point finds its cell. Drawn as one mesh of cells,
// each at its own level, not as faces.
let mixedScheme: TMixedScheme | null = null;
let mixedCells:
  | { ids: BigUint64Array; lookup: ReturnType<typeof createMixedLevelLookup> }
  | undefined;

let mainMeshes: Array<THREE.Mesh | undefined> = new Array(HEALPIX_NUMCHUNKS);

// The coarsest level of a multi-resolution dataset at the selected slice. A
// finer level takes its colour range from it and is drawn over it, so the
// range holds still and nothing is empty where the finer level has no cells.
type TBackdropFrame = {
  key: string;
  min: number;
  max: number;
  histogramSummaries: THistogramSummary[];
  batches: THealpixBatch[];
};
let backdropFrame: TBackdropFrame | undefined;
let backdropKey: string | undefined;
const backdropMeshes: Array<THREE.Mesh | undefined> = new Array(
  HEALPIX_NUMCHUNKS
);

function drawnMeshes() {
  return [...backdropMeshes, ...mainMeshes];
}

onColormapChange(() => updateColormap(drawnMeshes()));

onProjectionChange(updateMeshProjectionUniforms);
onMotionStateChange(updateMeshProjectionUniforms);

const scalarCache = useScalarFieldCache({
  updateHistogram,
  updateColormap: () => updateColormap(drawnMeshes()),
  redraw,
});

const streamlines = useStreamlineLayer({
  getScene,
  redraw,
  projectionHelper,
  onProjectionChange,
  registerAnimationCallback,
});

const rgbLayer = useRgbLayer({
  getScene,
  redraw,
  projectionHelper,
  isSceneInMotion,
  onProjectionChange,
  onMotionStateChange,
  load: loadRgbComposite,
});

const volume = useVolume({
  getDatasources: () => props.datasources,
  getScene,
  getRenderer,
  redraw,
  projectionHelper,
  isSceneInMotion,
  onProjectionChange,
  onMotionStateChange,
});

/**
 * Update projection uniforms on all mesh materials.
 * This is the fast path - no geometry rebuild needed.
 */
function updateMeshProjectionUniforms() {
  updateProjectionMeshes(drawnMeshes(), {
    redraw,
    projectionHelper: projectionHelper.value,
    isSceneInMotion: isSceneInMotion.value,
  });
}

const { datasourceUpdate } = useGridDataLoader({
  getDatasources: () => props.datasources,
  getDataVar,
  fetchAndRenderData,
  scalarCache,
  clearHoverLookup,
  prepareDatasource: prepareLevel,
  canLoadByView: () => levelWindowable,
  viewWindowStale,
  updateColormap: () => updateColormap(drawnMeshes()),
  refreshStreamlines: async (reuseCached) => {
    if (lastStreamlineContext) {
      await updateStreamlines(lastStreamlineContext, reuseCached);
    }
  },
  suspendStreamlines: () => {
    streamlineRequestRevision++;
    store.streamlineLoading = false;
    store.streamlineProgress = undefined;
  },
});

function coerceInteger(value: unknown): number | null {
  const cast = typeof value === "number" ? value : Number(value);

  return Number.isInteger(cast) && cast > 0 ? cast : null;
}

function coerceOrder(value: unknown): healpixGeo.IndexingScheme | null {
  const order = value === undefined || value === null ? null : String(value);

  // translate, but let healpixGeo validate
  if (order === "nest") {
    return "nested" as healpixGeo.IndexingScheme;
  } else {
    return order as healpixGeo.IndexingScheme;
  }
}

function coerceScheme(value: unknown): healpixGeo.IndexingScheme | null {
  const scheme = value === undefined || value === null ? null : String(value);

  return scheme as healpixGeo.IndexingScheme;
}

function coerceEllipsoid(value: unknown): healpixGeo.EllipsoidInput | null {
  return value === undefined || value === null
    ? null
    : (value as healpixGeo.EllipsoidInput);
}

async function gridFromEasygemsConvention(
  sources: TSources
): Promise<healpixGeo.Grid | null> {
  try {
    const crs = await ZarrDataManager.getCRSInfo(
      sources,
      levelVariable(sources)
    );
    const nside = coerceInteger(crs.attrs["healpix_nside"]);
    const scheme = coerceOrder(crs.attrs["healpix_order"]);

    if (nside !== null && scheme !== null) {
      return new healpixGeo.Grid({ scheme: scheme, level: Math.log2(nside) });
    }
    // CRS variable exists but has no usable nside or order
  } catch {
    // No CRS variable
  }

  // try the next convention
  return null;
}

function isMixedLevels(metadata: TZarrDggsMetadata) {
  return (
    mixedLevelScheme(metadata) !== null &&
    metadata.compression !== DggsCompression.COMPACTED &&
    metadata.compression !== DggsCompression.RANGES
  );
}

async function gridFromDggsConvention(
  sources: TSources
): Promise<healpixGeo.Grid | null> {
  const metadata = await ZarrDataManager.getDggsMetadata(
    sources,
    levelVariable(sources)
  );
  if (metadata !== null) {
    if (isMixedLevels(metadata)) {
      // the level is in the ids: the grid's own level is not used
      return new healpixGeo.Grid({
        scheme: "zuniq" as healpixGeo.IndexingScheme,
        level: 0,
        ellipsoid: coerceEllipsoid(metadata["ellipsoid"]),
      });
    }
    const level = coerceInteger(metadata["refinement_level"]);
    const scheme = coerceScheme(metadata["indexing_scheme"]);
    const ellipsoid = coerceEllipsoid(metadata["ellipsoid"]);

    if (level !== null && scheme !== null) {
      // ellipsoid is optional
      return new healpixGeo.Grid({ scheme, level, ellipsoid });
    }
  }

  // try another convention
  return null;
}

/**
 * Derive nside from the length of the (last) cell dimension, assuming a global
 * grid where `ncells = 12 * nside^2`. Returns null unless that yields an exact
 * positive integer nside, so it never misfires on limited-area data.
 */
function inferGridFromCellCount(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>
): healpixGeo.Grid | null {
  const ncells = datavar.shape[datavar.shape.length - 1];
  if (!ncells) {
    return null;
  }

  const nside = coerceInteger(Math.sqrt(ncells / 12));
  if (nside !== null) {
    const level = Math.log2(nside);
    return new healpixGeo.Grid({ scheme: "nested", level: level });
  }

  // try another convention
  return null;
}

async function getHealpixGridParameters(
  sources = props.datasources!
): Promise<healpixGeo.Grid> {
  const fromEasygems = await gridFromEasygemsConvention(sources);
  if (fromEasygems !== null) {
    return fromEasygems;
  }

  const fromDggsConvention = await gridFromDggsConvention(sources);
  if (fromDggsConvention !== null) {
    return fromDggsConvention;
  }

  // last resort: assume nested / spherical and infer level from a global grid's cell count (12 * 4^level)
  const datavar = await ZarrDataManager.getVariableInfo(
    ZarrDataManager.getDatasetSource(sources, levelVariable(sources)),
    levelVariable(sources)
  );
  const fromShape = await inferGridFromCellCount(datavar);
  if (fromShape !== null) {
    return fromShape;
  }

  throw new Error(
    "Could not determine HEALPix grid parameters: no valid convention metadata on the grid mapping variable" +
      " or in the group metadata (tried the Easygems and dggs zarr conventions), and " +
      "the cell-dimension length is not 12 * nside^2."
  );
}

/**
 * The variable shown, on the level `sources` reads: the backdrop reads the
 * coarsest level, and a cell reader keeps reading the level it was made for.
 */
function levelVariable(sources: TSources) {
  return variableOnLevel(
    sources.levels,
    varnameSelector.value,
    sources.selectedLevel ?? 0
  );
}

function unpackGrid(): healpixGeo.Grid {
  const grid = healpixGrid.value;
  if (grid === null) {
    throw new Error("failed to fetch grid parameters");
  }
  return grid as healpixGeo.Grid;
}

/**
 * Names to try for the cell-id coordinate of the level's variable (see
 * healpixCellCoordinateNames).
 */
async function getCellCoordinateNames(sources = props.datasources!) {
  const dggsMetadata = await ZarrDataManager.getDggsMetadata(
    sources,
    levelVariable(sources)
  );
  return healpixCellCoordinateNames(dggsMetadata?.["coordinate"]);
}

// The cells of levels whose coordinate is compressed, read once: it holds one
// id per run of cells, not one per cell.
const compressedCells = new Map<string, Promise<TCompressedCells>>();
type TCompressedCells = ReturnType<typeof createCompactedCells>;

/**
 * The stored cells of a level whose `cell` coordinate is `"compacted"`
 * (`zuniq` ids) or `"ranges"`, or undefined when it is stored as it is.
 */
async function getCompressedCells(sources = props.datasources!) {
  const variable = levelVariable(sources);
  const metadata = await ZarrDataManager.getDggsMetadata(sources, variable);
  const compression = metadata?.compression;
  if (
    compression !== DggsCompression.COMPACTED &&
    compression !== DggsCompression.RANGES
  ) {
    return undefined;
  }
  const path = ZarrDataManager.resolveVariablePath(
    variable,
    (await getCellCoordinateNames(sources))[0]
  );
  const source = ZarrDataManager.getDatasetSource(sources, variable);
  const key = JSON.stringify([source.store, source.dataset, path, compression]);
  let cells = compressedCells.get(key);
  if (!cells) {
    cells = (async () => {
      const level = (await getHealpixGridParameters(sources)).level;
      const ids = (await fetchHealpixVariableData(
        [],
        path,
        sources
      )) as ArrayLike<number | bigint>;
      return (
        compression === DggsCompression.RANGES
          ? createRangeCells
          : createCompactedCells
      )(level, ids);
    })();
    compressedCells.set(key, cells);
    cells.catch(() => compressedCells.delete(key));
  }
  return cells;
}

async function getCells(sources = props.datasources!) {
  try {
    const compressed = await getCompressedCells(sources);
    if (compressed) {
      return await compressed.slice(0, compressed.length);
    }
  } catch {
    return undefined;
  }
  for (const cellCoord of await getCellCoordinateNames(sources)) {
    try {
      const rawCells = await fetchHealpixVariableData(
        [],
        ZarrDataManager.resolveVariablePath(levelVariable(sources), cellCoord),
        sources
      );

      return Array.from(rawCells, (cell) => Number(cell));
    } catch {
      // no such coordinate, try the next name
    }
  }
  return undefined;
}

/**
 * Whether the selected level is loaded by view: a large level other than the
 * coarsest, which is the backdrop of the others and is always loaded whole.
 * Streamlines, volumes and "Load whole level" read the whole level, up to
 * the whole-level cap.
 */
function loadsByView() {
  const sources = props.datasources!;
  const readsWholeLevel =
    store.levelWhole ||
    store.isStreamlineLayerEnabled() ||
    store.isVolumeLayerEnabled();
  return (
    levelWindowable &&
    (sources.selectedLevel ?? 0) !== coarsestLevel(sources.levels) &&
    levelCellCount >
      (readsWholeLevel ? DEFAULT_MAX_LEVEL_CELLS : DEFAULT_MAX_VIEW_CELLS)
  );
}

/** Blocks the view window of the selected level may hold. */
function blockBudget(grid: healpixGeo.Grid) {
  return Math.floor(
    DEFAULT_MAX_VIEW_CELLS / 4 ** (grid.level - healpixBlockLevel(grid.level))
  );
}

function viewBlocks() {
  const grid = unpackGrid();
  return store.viewFootprint
    ? healpixViewBlocks(
        grid,
        store.viewFootprint,
        VIEW_WINDOW_MARGIN,
        blockBudget(grid)
      )
    : [];
}

function viewWindowStale() {
  if (!loadsByView()) {
    return loadedBlocks !== undefined;
  }
  if (loadedBlocks === undefined) {
    return true;
  }
  if (!store.viewFootprint) {
    return false;
  }
  const grid = unpackGrid();
  const loaded = new Set(loadedBlocks);
  return healpixNeededBlocks(grid, store.viewFootprint, blockBudget(grid)).some(
    (block) => !loaded.has(block)
  );
}

/** A reader of the selected level's sorted `cell` coordinate, kept per level. */
function readCells(
  coordinate: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  cellPath: string
) {
  const sources = props.datasources!;
  const key = `${sources.selectedLevel ?? 0}:${cellPath}`;
  if (cellsReader?.key !== key) {
    // the reader keeps reading this level, whatever is selected later
    const level = { ...sources };
    cellsReader = {
      key,
      cells: createSortedCells(
        coordinate.shape[0],
        coordinate.chunks[0],
        async (start, end) =>
          (await fetchHealpixVariableData(
            [zarr.slice(start, end)],
            cellPath,
            level
          )) as ArrayLike<number | bigint>
      ),
    };
  }
  return cellsReader.cells;
}

/** Read the ids of cells of mixed levels, and switch to drawing them. */
async function prepareMixedLevels(
  grid: healpixGeo.Grid,
  cellCount: number,
  scheme: TMixedScheme
) {
  const sources = props.datasources!;
  const path = ZarrDataManager.resolveVariablePath(
    levelVariable(sources),
    (await getCellCoordinateNames(sources))[0]
  );
  const raw = (await fetchHealpixVariableData([], path, sources)) as ArrayLike<
    number | bigint
  >;
  if (raw.length !== cellCount) {
    throw new Error(
      `The cell coordinate has ${raw.length} cells, the data ${cellCount}.`
    );
  }
  const ids = toZuniqIds(raw, scheme);
  const lookup = createMixedLevelLookup(grid, ids);
  if (disposed) {
    lookup.dispose();
    return;
  }
  mixedCells?.lookup.dispose();
  mixedCells = { ids, lookup };
  mixedScheme = scheme;
  healpixGrid.value = grid;
  levelCellCount = cellCount;
  levelWindowable = false;
  sortedCells = undefined;
  loadedBlocks = undefined;
}

/**
 * Read what the stored level allows: its grid, its size, and whether it can
 * be loaded by view (nested, in a pyramid with a coarsest level to draw
 * beneath, and either dense or with an ascending `cell` coordinate). Then
 * switch to it and to the blocks in view in one step.
 */
// eslint-disable-next-line max-lines-per-function
async function prepareLevel() {
  const sources = props.datasources!;
  const variable = varnameSelector.value;
  const grid = await getHealpixGridParameters();
  const datavar = await ZarrDataManager.getVariableInfoByDatasetSources(
    sources,
    variable
  );
  const cellCount = datavar.shape[datavar.shape.length - 1];
  const metadata = await ZarrDataManager.getDggsMetadata(sources, variable);
  if (metadata && isMixedLevels(metadata)) {
    await prepareMixedLevels(grid, cellCount, mixedLevelScheme(metadata)!);
    return;
  }
  mixedScheme = null;
  mixedCells?.lookup.dispose();
  mixedCells = undefined;
  let windowable = false;
  let cells: TCellIndex | undefined;
  // A coordinate that says it is compressed but cannot be read is an error:
  // read as one id per cell, its ids would place the data wrongly.
  const compressed =
    grid.scheme === "nested" ? await getCompressedCells(sources) : undefined;
  if (compressed) {
    if (compressed.length !== cellCount) {
      throw new Error(
        `The compressed cell coordinate holds ${compressed.length} cells, the data ${cellCount}.`
      );
    }
    windowable = coarsestLevelOf(sources.levels, variable) !== undefined;
    cells = windowable ? compressed : undefined;
  } else if (
    coarsestLevelOf(sources.levels, variable) !== undefined &&
    grid.scheme === "nested"
  ) {
    const cellPath = ZarrDataManager.resolveVariablePath(
      variable,
      (await getCellCoordinateNames())[0]
    );
    const coordinate = await ZarrDataManager.getVariableInfoByDatasetSources(
      sources,
      cellPath
    ).catch(() => undefined);
    if (coordinate) {
      const reader = readCells(coordinate, cellPath);
      windowable = await reader.isAscending();
      cells = windowable ? reader : undefined;
    } else {
      windowable = cellCount === 12 * grid.nside ** 2;
    }
  }
  // Nothing below waits: a view change in between never sees half of two
  // levels.
  healpixGrid.value = grid;
  levelCellCount = cellCount;
  levelWindowable = windowable;
  sortedCells = cells;
  loadedBlocks = loadsByView() ? viewBlocks() : undefined;
}

/** Indices `[start, end)` of the stored cells with ids in a nested range. */
async function storedIndices(range: { start: number; end: number }) {
  // Dense levels store cell `n` at index `n`; sparse ones are searched.
  return sortedCells
    ? {
        start: await sortedCells.lowerBound(range.start),
        end: await sortedCells.lowerBound(range.end),
      }
    : range;
}

/** The indices of the `cell` dimension that the loaded blocks read. */
function loadedIndices(grid: healpixGeo.Grid) {
  return Promise.all(
    healpixBlockRanges(
      loadedBlocks!,
      4 ** (grid.level - healpixBlockLevel(grid.level))
    ).map(storedIndices)
  );
}

/** The stored cells with ids in a nested range, and their values. */
async function fetchCellRange(
  range: { start: number; end: number },
  indices: (number | zarr.Slice | null)[],
  variable?: string
) {
  const { start, end } = await storedIndices(range);
  if (start === end) {
    return { data: new Float32Array(), cells: [] as number[] };
  }
  const selection = indices.slice();
  selection[selection.length - 1] = zarr.slice(start, end);
  const cells = sortedCells
    ? await sortedCells.slice(start, end)
    : Array.from({ length: end - start }, (_, index) => start + index);
  if (cells[0] < range.start || cells[cells.length - 1] >= range.end) {
    throw new Error("The cell coordinate is not in ascending order.");
  }
  return {
    data: castDataVarToFloat32(
      await fetchHealpixVariableData(selection, variable)
    ),
    cells,
  };
}

/** The cells of one face that the loaded blocks hold, and their values. */
async function fetchFaceBlocks(
  faceIndex: number,
  grid: healpixGeo.Grid,
  indices: (number | zarr.Slice | null)[],
  variable?: string
) {
  const blockLevel = healpixBlockLevel(grid.level);
  const ranges = healpixBlockRanges(
    loadedBlocks!.filter(
      (block) => Math.floor(block / 4 ** blockLevel) === faceIndex
    ),
    4 ** (grid.level - blockLevel)
  );
  const parts = await Promise.all(
    ranges.map((range) => fetchCellRange(range, indices, variable))
  );
  let length = 0;
  for (const part of parts) {
    length += part.data.length;
  }
  const data = new Float32Array(length);
  const cells: number[] = [];
  for (const part of parts) {
    data.set(part.data, cells.length);
    for (const cell of part.cells) {
      cells.push(cell);
    }
  }
  return { data, cells };
}

function fetchHealpixVariableData(
  selection: (number | zarr.Slice | null)[],
  variable?: string,
  sources = props.datasources!
) {
  return getGridVariableData({
    source: ZarrDataManager.getDatasetSource(sources, levelVariable(sources)),
    variable: variable ?? levelVariable(sources),
    format: sources.zarr_format,
    selection,
  });
}

function createGeometry({
  positionValues,
  uv,
  latLonValues,
  indices,
}: THealpixBatch) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positionValues, 3)
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  // Add latLon attribute for GPU projection
  geometry.setAttribute(
    "latLon",
    new THREE.Float32BufferAttribute(latLonValues, 2)
  );
  return createTriangleWrapProjectionGeometry(geometry);
}

function fitCameraToMixedCells(grid: healpixGeo.Grid, ids: BigUint64Array) {
  if (ids.length === 0) {
    return;
  }
  // the centres of the cells, as latitude and longitude
  const centres = grid.healpixToLonLat(ids);
  const latLon = new Float32Array(centres.length);
  for (let at = 0; at < ids.length; at++) {
    latLon[2 * at] = centres[2 * at + 1];
    latLon[2 * at + 1] = centres[2 * at];
  }
  fitCameraToDataset([
    {
      geometry: new THREE.BufferGeometry().setAttribute(
        "latLon",
        new THREE.BufferAttribute(latLon, 2)
      ),
    },
  ]);
}

function fitCameraToCells(grid: healpixGeo.Grid, cells: number[] | undefined) {
  if (!cells || disposed) {
    return;
  }
  const regions = [];
  for (let face = 0; face < HEALPIX_NUMCHUNKS; face++) {
    const rect = getHealpixFaceDataRect(face, grid.nside, cells);
    if (rect) {
      regions.push({
        geometry: new THREE.BufferGeometry().setAttribute(
          "latLon",
          new THREE.BufferAttribute(
            buildHealpixRegionCoordinates(grid, face, rect),
            2
          )
        ),
      });
    }
  }
  // Cell coordinates describe the entire cutout before any face data is loaded.
  fitCameraToDataset(regions);
}

async function showMagnitude(scalar: TVectorMagnitudeData) {
  const context = lastStreamlineContext;
  if (!context) {
    return;
  }
  await scalarCache.showMagnitude(scalar, () => {
    const { grid, cellCoord } = context;
    const textures: THealpixTexture[] = [];
    for (let faceIndex = 0; faceIndex < HEALPIX_NUMCHUNKS; faceIndex++) {
      const range = getHealpixFaceRange(faceIndex, grid.nside, cellCoord);
      if (range.start === range.end) {
        continue;
      }
      textures.push({
        batchIndex: faceIndex,
        ...buildHealpixTexture(
          scalar.data.subarray(range.start, range.end),
          faceIndex,
          grid.nside,
          range.cells
        ),
      });
    }
    return () => textures.forEach((texture) => updateHealpixTexture(texture));
  });
}

async function prepareDimensionData(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>
) {
  const dimensionNames = await ZarrDataManager.getDimensionNames(
    props.datasources!,
    varnameSelector.value
  );
  selectedDimensionNames.value = dimensionNames;
  const { dimensionRanges, indices } = buildDimensionRangesAndIndices(
    datavar,
    dimensionNames,
    paramDimIndices.value,
    paramDimMinBounds.value,
    paramDimMaxBounds.value,
    dimSlidersValues.value.length > 0 ? dimSlidersValues.value : null,
    [datavar.shape.length - 1],
    varinfo.value?.dimRanges
  );

  return { dimensionRanges, indices };
}

function makeHealpixVectorField(
  grid: healpixGeo.Grid,
  cellCoord: number[] | undefined,
  uValues: Float32Array,
  vValues: Float32Array
) {
  const cellIndex = cellCoord
    ? new Map(cellCoord.map((pixel, index) => [pixel, index]))
    : undefined;

  const latitudes = new Float32Array(179);
  const longitudes = new Float32Array(360);

  const nCoords = latitudes.length * longitudes.length;
  const bytesPerElement = 8;
  const pageSize = 65536;
  const memory = new WebAssembly.Memory({
    initial: Math.ceil((2 * nCoords * bytesPerElement) / pageSize),
  });
  const coords = new Float64Array(memory.buffer);

  for (let index = 0; index < nCoords; index++) {
    let y = Math.floor(index / 360);
    let x = index % 360;

    const lon = x - 180;
    const lat = y - 89;

    coords[2 * index] = lon;
    coords[2 * index + 1] = lat;

    longitudes[x] = lon;
    latitudes[y] = lat;
  }

  const nestedGrid = grid.replace({ scheme: "nested" });
  let pixels = nestedGrid.lonLatToHealpix(coords);

  const uData = new Float32Array(nCoords);
  const vData = new Float32Array(nCoords);

  for (let outputIndex = 0; outputIndex < pixels.length; outputIndex++) {
    const pixel = Number(pixels[outputIndex]); // assume this never exceeds 2^53 - 1, which is true for level < 25
    const inputIndex = cellIndex ? cellIndex.get(pixel) : pixel;
    const u = inputIndex === undefined ? NaN : uValues[inputIndex];
    const v = inputIndex === undefined ? NaN : vValues[inputIndex];
    uData[outputIndex] = u === HEALPIX_UNSEEN ? NaN : u;
    vData[outputIndex] = v === HEALPIX_UNSEEN ? NaN : v;
  }

  return new RegularVectorField(latitudes, longitudes, uData, vData);
}

// eslint-disable-next-line max-lines-per-function
async function updateStreamlines(
  context: TStreamlineContext,
  reuseCached = false
) {
  const requestRevision = ++streamlineRequestRevision;
  const variableNames = Object.keys(
    (props.datasources && currentLevel(props.datasources)?.datasources) ?? {}
  );
  const pair = resolveVectorVariablePair(
    variableNames,
    varnameSelector.value,
    store.streamlineSelection,
    store.isStreamlineLayerEnabled() ? store.streamlinePair : undefined
  );
  if (!pair || !props.datasources) {
    cachedMagnitude = undefined;
    cachedStreamlineKey = undefined;
    store.setStreamlineMagnitudeInfo(undefined);
    streamlines.clear();
    return;
  }
  const requestKey = JSON.stringify({
    indices: context.indices,
    nside: context.grid.nside,
    cells: context.cellCoord
      ? [
          context.cellCoord.length,
          context.cellCoord[0],
          context.cellCoord.at(-1),
        ]
      : undefined,
    pair: [pair.u, pair.v],
    level: store.streamlineLevelIndex,
  });
  if (
    reuseCached &&
    requestKey === cachedStreamlineKey &&
    streamlines.showCached()
  ) {
    if (store.streamlineMagnitudeDisplayed && cachedMagnitude) {
      await showMagnitude(cachedMagnitude);
    }
    return;
  }
  const nside = context.grid.nside;

  if (!store.isStreamlineLayerEnabled()) {
    if (requestKey === cachedStreamlineKey) {
      store.setStreamlinePair(pair);
    } else {
      cachedMagnitude = undefined;
      cachedStreamlineKey = undefined;
      store.setStreamlineMagnitudeInfo(undefined);
      streamlines.setAvailablePair(pair);
    }
    return;
  }
  if (loadedBlocks) {
    // only a level picked by hand that is over the whole-level cap gets here
    cachedMagnitude = undefined;
    cachedStreamlineKey = undefined;
    store.setStreamlineMagnitudeInfo(undefined);
    streamlines.clear(STREAMLINES_NEED_WHOLE_LEVEL);
    return;
  }
  streamlines.startLoading();
  try {
    const expectedDataLength = context.cellCoord?.length ?? 12 * nside * nside;
    const components = await loadVectorComponents({
      pair,
      datasources: props.datasources,
      getDataVar,
      currentDimensionNames: selectedDimensionNames.value,
      currentIndices: context.indices,
      spatialDimensionNames: [selectedDimensionNames.value.at(-1)!],
      expectedDataLength,
      selectedLevelIndex: store.streamlineLevelIndex,
    });
    if (requestRevision !== streamlineRequestRevision) {
      return;
    }
    store.setStreamlineLevelInfo(components?.levelInfo);
    store.setStreamlineMagnitudeInfo(
      components?.magnitudeInfo,
      components?.canDeriveMagnitude
    );
    if (!components || components.incompatibility !== undefined) {
      cachedMagnitude = undefined;
      cachedStreamlineKey = undefined;
      streamlines.clear(components?.incompatibility);
      return;
    }
    if (
      !(await streamlines.prepareField(
        () => requestRevision === streamlineRequestRevision
      ))
    ) {
      return;
    }
    const magnitude =
      components.magnitudeInfo && components.canDeriveMagnitude
        ? createVectorMagnitudeData(
            components.uData,
            components.vData,
            components.magnitudeInfo
          )
        : undefined;
    const rendered = await streamlines.setField(
      makeHealpixVectorField(
        context.grid,
        context.cellCoord,
        components.uData,
        components.vData
      ),
      pair,
      () => requestRevision === streamlineRequestRevision,
      async () => {
        if (store.streamlineMagnitudeDisplayed && magnitude) {
          await showMagnitude(magnitude);
        } else {
          await scalarCache.restoreScalar();
        }
      }
    );
    if (!rendered || requestRevision !== streamlineRequestRevision) {
      return;
    }
    cachedMagnitude = magnitude;
    cachedStreamlineKey = requestKey;
  } catch (error) {
    if (requestRevision === streamlineRequestRevision) {
      streamlines.clear();
      logError(error, "Could not render vector streamlines");
    }
  }
}

async function getDimensionValues(
  dimensionRanges: TDimensionRange[],
  indices: (number | zarr.Slice | null)[]
) {
  const dimValues = await fetchDimensionDetails(
    varnameSelector.value,
    props.datasources!,
    dimensionRanges,
    indices
  );
  return dimValues;
}

function disposeHealpixMesh(batchIndex: number, target = mainMeshes) {
  const mesh = target[batchIndex];
  if (!mesh) {
    return;
  }
  mesh.geometry.dispose();
  const mat = mesh.material as THREE.ShaderMaterial;
  if (mat) {
    if (mat.uniforms?.data?.value?.dispose) {
      mat.uniforms.data.value.dispose();
    }
    mat.dispose();
  }
  getScene()?.remove(mesh);
  target[batchIndex] = undefined;
  if (target === mainMeshes) {
    rgbLayer.updateGeometry(batchIndex);
  }
}

function createHealpixMesh(
  batchIndex: number,
  geometry: THREE.InstancedBufferGeometry,
  target = mainMeshes
) {
  const { addOffset, scaleFactor } = getColormapScaleOffset(
    store.selection?.low as number,
    store.selection?.high as number,
    invertColormap.value
  );
  const material = makeGpuProjectedTextureMaterial(
    new THREE.Texture(),
    colormap.value,
    addOffset,
    scaleFactor
  );
  material.uniforms.useTriangleWrapCull.value = 1;
  const mesh = createWrappedProjectionMesh(
    geometry,
    material,
    projectionHelper.value.type
  );
  mesh.frustumCulled = false;
  if (target === backdropMeshes) {
    backdropMaterial(material);
    mesh.renderOrder = BACKDROP_RENDER_ORDER;
  } else {
    levelMaterial(material);
  }
  target[batchIndex] = mesh;
  getScene()?.add(mesh);
  return mesh;
}

function updateHealpixBatch(batch: THealpixBatch, target = mainMeshes) {
  if (batch.width === 0 || batch.height === 0) {
    // No cells of a regional/sparse dataset fall in this face.
    disposeHealpixMesh(batch.batchIndex, target);
    return;
  }
  const geometry = createGeometry(batch);
  let mesh = target[batch.batchIndex];
  if (mesh) {
    mesh.geometry.dispose();
    setupProjectionGeometryWrap(geometry);
    mesh.geometry = geometry;
    if (target === mainMeshes) {
      rgbLayer.updateGeometry(batch.batchIndex, geometry);
    }
  } else {
    mesh = createHealpixMesh(batch.batchIndex, geometry, target);
  }
  updateHealpixTexture(batch, target);
  updateMeshProjectionUniforms();
}

type THealpixTexture = Pick<
  THealpixBatch,
  "batchIndex" | "dataValues" | "width" | "height" | "dataRect"
>;

function updateHealpixTexture(batch: THealpixTexture, target = mainMeshes) {
  const mesh = target[batch.batchIndex];
  if (!mesh) {
    return;
  }
  mesh.userData.dataRect = batch.dataRect;
  const material = mesh.material as THREE.ShaderMaterial;
  material.uniforms.data.value.dispose();
  const texture = new THREE.DataTexture(
    batch.dataValues,
    batch.width,
    batch.height,
    THREE.RedFormat,
    THREE.FloatType,
    THREE.UVMapping
  );
  texture.needsUpdate = true;
  material.uniforms.data.value = texture;
  material.uniforms.dataUvOffset.value.set(batch.dataRect.u, batch.dataRect.v);
  material.uniforms.dataUvScale.value.set(
    batch.dataRect.width,
    batch.dataRect.height
  );
  // Only crop to the rect when it's a genuine sub-region of the face (a
  // regional/sparse dataset); a full face has nothing to discard around.
  material.uniforms.clipToDataRect.value =
    batch.dataRect.width < 1 || batch.dataRect.height < 1 ? 1 : 0;
}

function healpixBuildOptions(
  grid: healpixGeo.Grid,
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>
) {
  const helper = projectionHelper.value;
  return {
    grid: {
      scheme: grid.scheme,
      level: grid.level,
      ellipsoid: {
        // eslint-disable-next-line camelcase
        semi_major_axis: grid.semiMajorAxis,
        // eslint-disable-next-line camelcase
        semi_minor_axis: grid.semiMajorAxis * (1 - grid.flattening),
      },
    },
    attributes: datavar.attrs,
    ...getHealpixMissingAndFillValues(datavar),
    projectionType: helper.type,
    projectionCenter: { lat: helper.center.lat, lon: helper.center.lon },
  };
}

/** Cells of mixed levels: all of them in one batch, each drawn at its level. */
async function processMixedCells(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  indices: (number | zarr.Slice | null)[],
  deferDisplay: boolean,
  isCurrent: () => boolean
) {
  const { ids } = mixedCells!;
  const selection = indices.slice();
  selection[selection.length - 1] = zarr.slice(0, ids.length);
  if (!deferDisplay) {
    clearHoverLookup();
  }
  const data = castDataVarToFloat32(await fetchHealpixVariableData(selection));
  if (disposed || !isCurrent()) {
    return;
  }
  const batch = await buildHealpixFace({
    ...healpixBuildOptions(unpackGrid(), datavar),
    faceIndex: 0,
    data,
    zuniqCells: ids,
  });
  if (!isCurrent()) {
    return;
  }
  const { min, max } = batch.histogramSummary;
  if (!deferDisplay) {
    updateHealpixBatch(batch);
  }
  return {
    dataMin: min,
    dataMax: max,
    histogramSummaries: [batch.histogramSummary],
    textures: [
      {
        batchIndex: batch.batchIndex,
        dataValues: batch.dataValues,
        width: batch.width,
        height: batch.height,
        dataRect: batch.dataRect,
      },
    ],
    batches: deferDisplay ? [batch] : [],
  };
}

// eslint-disable-next-line max-lines-per-function
async function processHealpixChunks(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  cells: number[] | undefined,
  grid: healpixGeo.Grid,
  indices: (number | zarr.Slice | null)[],
  deferDisplay: boolean,
  isCurrent: () => boolean,
  // the backdrop reads another level, whole
  sources = props.datasources!,
  byView = loadedBlocks !== undefined
) {
  let dataMin = Number.POSITIVE_INFINITY;
  let dataMax = Number.NEGATIVE_INFINITY;
  const histogramSummaries: THistogramSummary[] = [];
  const textures: THealpixTexture[] = [];
  const batches: THealpixBatch[] = [];
  const options = healpixBuildOptions(grid, datavar);
  if (!deferDisplay) {
    clearHoverLookup();
  }
  // Read one face at a time; with streamlines, stage the complete replacement.
  for (let faceIndex = 0; faceIndex < HEALPIX_NUMCHUNKS; faceIndex++) {
    if (disposed || !isCurrent()) {
      return;
    }
    const range = getHealpixFaceRange(faceIndex, grid.nside, cells);
    const selection = indices.slice();
    selection[selection.length - 1] = zarr.slice(range.start, range.end);
    const face = byView
      ? await fetchFaceBlocks(faceIndex, grid, indices)
      : {
          data:
            range.start === range.end
              ? new Float32Array()
              : castDataVarToFloat32(
                  await fetchHealpixVariableData(selection, undefined, sources)
                ),
          cells: range.cells,
        };
    if (disposed || !isCurrent()) {
      return;
    }
    const batch = await buildHealpixFace({ ...options, faceIndex, ...face });
    const summary = batch.histogramSummary;
    histogramSummaries.push(summary);
    dataMin = dataMin > summary.min ? summary.min : dataMin;
    dataMax = dataMax < summary.max ? summary.max : dataMax;
    textures.push({
      batchIndex: batch.batchIndex,
      dataValues: batch.dataValues,
      width: batch.width,
      height: batch.height,
      dataRect: batch.dataRect,
    });
    if (!isCurrent()) {
      return;
    }
    if (deferDisplay) {
      batches.push(batch);
    } else {
      updateHealpixBatch(batch);
    }
  }
  return { dataMin, dataMax, histogramSummaries, textures, batches };
}

/** Load the coarsest level at the selected slice, unless it is on screen. */
async function loadBackdrop(
  indices: (number | zarr.Slice | null)[],
  isCurrent: () => boolean
) {
  const sources = props.datasources!;
  const level = coarsestLevelOf(sources.levels, varnameSelector.value);
  if (level === undefined || level === (sources.selectedLevel ?? 0)) {
    return undefined;
  }
  const coarse = { ...sources, selectedLevel: level };
  const variable = levelVariable(coarse);
  const key = JSON.stringify([level, variable, indices]);
  if (backdropFrame?.key === key) {
    return backdropFrame;
  }
  const datavar = await getDataVar(variable, coarse);
  if (!datavar) {
    return undefined;
  }
  const result = await processHealpixChunks(
    datavar,
    await getCells(coarse),
    await getHealpixGridParameters(coarse),
    indices,
    true,
    isCurrent,
    coarse,
    false
  );
  if (!result) {
    return undefined;
  }
  backdropFrame = {
    key,
    min: result.dataMin,
    max: result.dataMax,
    histogramSummaries: result.histogramSummaries,
    batches: result.batches,
  };
  return backdropFrame;
}

/** Draw the coarsest level under a level that leaves part of the view empty. */
function showBackdrop(frame: TBackdropFrame | undefined) {
  const dense = levelCellCount === 12 * unpackGrid().nside ** 2;
  const wanted = frame && (loadedBlocks || !dense) ? frame : undefined;
  if (backdropKey === wanted?.key) {
    return;
  }
  backdropKey = wanted?.key;
  for (let face = 0; face < HEALPIX_NUMCHUNKS; face++) {
    disposeHealpixMesh(face, backdropMeshes);
  }
  wanted?.batches.forEach((batch) => updateHealpixBatch(batch, backdropMeshes));
}

// Reads the three channels face by face and draws them over the faces of the
// data grid, which are already meshed for the current selection.
async function loadRgbComposite(request: TRgbRequest) {
  const context = lastStreamlineContext;
  const datavar = lastDatavar;
  if (!context || !datavar) {
    return undefined;
  }
  const { grid, cellCoord } = context;
  const reads = await getRgbChannelReads(request, datavar, openRgbVariable);
  const batches: TRgbBatch[] = [];
  const bounds: { min: number; max: number }[] = [];
  for (let faceIndex = 0; faceIndex < HEALPIX_NUMCHUNKS; faceIndex++) {
    const mesh = mainMeshes[faceIndex];
    const range = getHealpixFaceRange(faceIndex, grid.nside, cellCoord);
    if (!mesh || range.start === range.end) {
      continue;
    }
    const channels = await Promise.all(
      reads.map((read) => readRgbFaceChannel(read, faceIndex, grid, range))
    );
    if (disposed || !request.isCurrent()) {
      return undefined;
    }
    // no block of the view window lies on this face
    if (!channels[0].values.length) {
      continue;
    }
    const textures = channels.map((channel) => {
      bounds.push(channel.bounds);
      return buildHealpixTexture(
        channel.values,
        faceIndex,
        grid.nside,
        channel.cells
      );
    });
    const [red, green, blue] = textures;
    batches.push({
      batchIndex: faceIndex,
      geometry: mesh.geometry,
      image: {
        data: interleaveRgba(red.dataValues, green.dataValues, blue.dataValues),
        width: red.width,
        height: red.height,
        dataRect: red.dataRect,
      },
    });
  }
  return { batches, bounds: mergeRgbBounds(bounds) };
}

async function readRgbFaceChannel(
  read: TRgbChannelRead,
  faceIndex: number,
  grid: healpixGeo.Grid,
  range: ReturnType<typeof getHealpixFaceRange>
) {
  const selection = read.selection.slice();
  selection[selection.length - 1] = zarr.slice(range.start, range.end);
  // a level loaded by view: the blocks the grid holds, as for its own data
  const { data: values, cells } = loadedBlocks
    ? await fetchFaceBlocks(faceIndex, grid, read.selection, read.variable)
    : {
        data: castDataVarToFloat32(
          await fetchHealpixVariableData(selection, read.variable)
        ),
        cells: range.cells,
      };
  const { missingValue, fillValue } = getHealpixMissingAndFillValues(
    read.datavar
  );
  const bounds = decodeVariableDataAndGetBounds(
    read.datavar,
    values,
    missingValue,
    fillValue
  );
  return { values, bounds, cells };
}

function openRgbVariable(variable: string) {
  return ZarrDataManager.getVariableInfo(
    ZarrDataManager.getDatasetSource(props.datasources!, varnameSelector.value),
    variable,
    props.datasources!.zarr_format
  );
}

function mixedHoverLookup(
  grid: healpixGeo.Grid,
  lat: number,
  lon: number
): TGridHoverLookupResult | null {
  const mesh = mainMeshes[0];
  const at = mixedCells?.lookup.find(
    ProjectionHelper.normalizeLongitude(lon),
    lat
  );
  if (!mesh || at === undefined) {
    return null;
  }
  const texture = (mesh.material as THREE.ShaderMaterial).uniforms.data
    .value as THREE.DataTexture;
  const value = (texture.image.data as Float32Array)[at];
  const centre = grid.healpixToLonLat(BigUint64Array.of(mixedCells!.ids[at]));
  const isMissing = !Number.isFinite(value) || value === HEALPIX_UNSEEN;
  return {
    lat: centre[1],
    lon: ProjectionHelper.normalizeLongitude(centre[0]),
    value: isMissing ? null : value,
    status: isMissing
      ? HOVERED_GRID_POINT_STATUS.MISSING
      : HOVERED_GRID_POINT_STATUS.VALUE,
  };
}

function healpixHoverLookup(
  lat: number,
  lon: number
): TGridHoverLookupResult | null {
  let grid;
  try {
    grid = unpackGrid();
  } catch {
    return null;
  }
  if (mixedScheme) {
    return mixedHoverLookup(grid, lat, lon);
  }

  const normalizedLon = ProjectionHelper.normalizeLongitude(lon);
  const coords = new Float64Array([normalizedLon, lat]);
  const pixelIndices = grid.lonLatToHealpix(coords);
  const pixelIndex = pixelIndices[0];

  const pixel = Number(pixelIndex);
  const faceSize = grid.nside * grid.nside;
  const mesh = mainMeshes[Math.floor(pixel / faceSize)];
  if (!mesh) {
    return null;
  }
  const texture = (mesh.material as THREE.ShaderMaterial).uniforms.data
    .value as THREE.DataTexture;
  // Hover reads the same array as the texture, without retaining a second 3 GiB grid.
  const data = texture.image.data as Float32Array;
  const dataRect = mesh.userData.dataRect as THealpixDataRect;
  const { x, y } = decodeHealpixFaceXY(pixel % faceSize);
  const localX = x - Math.round(dataRect.u * grid.nside);
  const localY = y - Math.round(dataRect.v * grid.nside);
  const value =
    localX < 0 ||
    localX >= texture.image.width ||
    localY < 0 ||
    localY >= texture.image.height
      ? NaN
      : data[localY * texture.image.width + localX];
  const pixelAngles = grid.healpixToLonLat(pixelIndices);

  const isMissing = !Number.isFinite(value) || value === HEALPIX_UNSEEN;
  return {
    lat: pixelAngles[1],
    lon: ProjectionHelper.normalizeLongitude(pixelAngles[0]),
    value: isMissing ? null : value,
    status: isMissing
      ? HOVERED_GRID_POINT_STATUS.MISSING
      : HOVERED_GRID_POINT_STATUS.VALUE,
  };
}

// eslint-disable-next-line max-lines-per-function
async function fetchAndRenderData(
  datavar: zarr.Array<zarr.DataType, zarr.AsyncReadable>,
  isCurrent: () => boolean,
  stageDisplay: boolean
) {
  const deferDisplay = store.isStreamlineLayerEnabled() || stageDisplay;
  const grid = unpackGrid();

  // A level loaded by view never reads its whole `cell` coordinate.
  const mixed = mixedScheme !== null;
  const cellCoord = loadedBlocks || mixed ? undefined : await getCells();
  if (mixed) {
    fitCameraToMixedCells(grid, mixedCells!.ids);
  } else {
    fitCameraToCells(grid, cellCoord);
  }
  const { dimensionRanges, indices } = await prepareDimensionData(datavar);
  const cellRanges = loadedBlocks && (await loadedIndices(grid));
  store.requestedDimRanges = dimensionRanges;
  store.requestedSpatialRanges = cellRanges
    ? [...dimensionRanges.slice(1).map(() => null), cellRanges]
    : null;
  // The backdrop (the coarsest level) is drawn and sets the range of every
  // level, unless each level is to take its own. One after the other: the
  // face worker runs a single build at a time.
  const rangeSource =
    !mixed && store.sharesLevelRange(datavar.attrs)
      ? await loadBackdrop(indices, isCurrent).catch(() => undefined)
      : undefined;
  const result = mixed
    ? await processMixedCells(datavar, indices, deferDisplay, isCurrent)
    : await processHealpixChunks(
        datavar,
        cellCoord,
        grid,
        indices,
        deferDisplay,
        isCurrent
      );
  if (!result) {
    return;
  }
  const { dataMin, dataMax, histogramSummaries, textures, batches } = result;

  // streamlines and volumes do not read cells of mixed levels
  lastStreamlineContext = mixed ? undefined : { indices, grid, cellCoord };
  lastDatavar = datavar;
  volume.setContext(
    loadedBlocks || mixed
      ? undefined
      : {
          dimensionNames: selectedDimensionNames.value,
          indices,
          grid: {
            kind: VOLUME_GRID_TYPES.HEALPIX,
            nside: grid.nside,
            cellCoordinates: cellCoord
              ? Float64Array.from(cellCoord)
              : undefined,
            options: {
              scheme: grid.scheme,
              level: grid.level,
              ellipsoid: {
                // eslint-disable-next-line camelcase
                semi_major_axis: grid.semiMajorAxis,
                // eslint-disable-next-line camelcase
                semi_minor_axis: grid.semiMajorAxis * (1 - grid.flattening),
              },
            },
          },
        }
  );

  if (!isCurrent()) {
    return;
  }
  const dimInfo = await getDimensionValues(dimensionRanges, indices);

  const scalarInfo = {
    attrs: datavar.attrs,
    dimInfo,
    bounds: {
      low: rangeSource?.min ?? dataMin,
      high: rangeSource?.max ?? dataMax,
    },
    dimRanges: dimensionRanges,
    rangeOrigin: levelRangeOrigin(
      Boolean(rangeSource),
      loadedBlocks !== undefined
    ),
  };
  let geometryPending = deferDisplay;
  const renderScalar = () => {
    showBackdrop(rangeSource);
    if (geometryPending) {
      batches.forEach((batch) => updateHealpixBatch(batch));
      batches.length = 0;
      geometryPending = false;
    } else {
      textures.forEach((texture) => updateHealpixTexture(texture));
    }
    setHoverLookup(healpixHoverLookup);
  };
  if (!isCurrent()) {
    return;
  }
  scalarCache.captureScalar({
    render: renderScalar,
    info: scalarInfo,
    indices: indices as number[],
    data: rangeSource?.histogramSummaries ?? histogramSummaries,
    isCurrent,
  });
  if (lastStreamlineContext) {
    await updateStreamlines(lastStreamlineContext);
  }
  if (isCurrent() && !store.streamlineMagnitudeDisplayed) {
    await scalarCache.restoreScalar();
  }
  if (isCurrent()) {
    await rgbLayer.setContext({
      indices,
      dimRanges: dimensionRanges,
      dimInfo,
      varname: varnameSelector.value,
      vars: currentLevel(props.datasources!).datasources,
      loaded: [props.datasources!.selectedLevel, loadedBlocks],
      isCurrent,
    });
  }
}

onBeforeMount(async () => {
  await datasourceUpdate();
  gridPrepared.value = true;
});

onBeforeUnmount(() => {
  disposed = true;
  mixedCells?.lookup.dispose();
  streamlineRequestRevision++;
  terminateHealpixWorker();
  terminateGridDataWorker();
  for (let ipix = 0; ipix < HEALPIX_NUMCHUNKS; ++ipix) {
    disposeHealpixMesh(ipix);
    disposeHealpixMesh(ipix, backdropMeshes);
  }
});

defineExpose({
  makeSnapshot,
  toggleRotate,
  applyCameraPreset,
});
</script>

<template>
  <div ref="box" class="globe_box" tabindex="0" autofocus>
    <canvas ref="canvas" class="globe_canvas"> </canvas>
  </div>
</template>
