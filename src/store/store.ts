import { defineStore } from "pinia";

import type { TIndexRange } from "@/lib/data/chunkLayout.ts";
import { sumsOverCells } from "@/lib/data/levels.ts";
import {
  createDefaultRgbSettings,
  type TRgbBounds,
  type TRgbSettings,
} from "@/lib/data/rgbComposite.ts";
import {
  levelAxesAreIdentical,
  type TStreamlineLevelInfo,
  type TVectorVariablePair,
  type TVectorVariableSelection,
} from "@/lib/data/vectorField.ts";
import type { TVectorMagnitudeInfo } from "@/lib/data/vectorMagnitude.ts";
import {
  LAND_SEA_MASK_MODES,
  type TLandSeaMaskMode,
} from "@/lib/layers/equirectLayer.ts";
import { deleteGeoJsonLayerData } from "@/lib/layers/geojsonLayerData.ts";
import type { TDistanceScale } from "@/lib/projection/distanceScale.ts";
import {
  PROJECTION_TYPES,
  type TProjectionCenter,
  type TProjectionType,
} from "@/lib/projection/projectionUtils.ts";
import type { TViewFootprint } from "@/lib/projection/viewFootprint.ts";
import type { TColorMap } from "@/lib/shaders/colormapShaders.ts";
import type {
  TVarInfo,
  TBounds,
  TDimensionRange,
} from "@/lib/types/GlobeTypes.ts";
import { MAX_VOLUME_CHANNEL_COUNT } from "@/lib/volume/volumeGrid.ts";
import {
  DEFAULT_BASEMAP,
  DEFAULT_BASEMAP_OPTIONS,
  type TBasemapEntry,
  type TBasemapOptions,
} from "@/utils/basemap.ts";
import type { TCatalog } from "@/utils/catalog.ts";
import type { THistogramSummary } from "@/utils/histogram.ts";
import { clamp, clampFiniteOrZero } from "@/utils/math.ts";

export const HOVERED_GRID_POINT_STATUS = {
  VALUE: "value",
  MISSING: "missing",
} as const;

export type THoveredGridPointStatus =
  (typeof HOVERED_GRID_POINT_STATUS)[keyof typeof HOVERED_GRID_POINT_STATUS];

export type THoveredGridPoint = {
  lat: number;
  lon: number;
  value: number | null;
  status: THoveredGridPointStatus;
  screenX: number;
  screenY: number;
};

export type THoveredGeoJsonFeature = {
  layerId: string;
  layerName: string;
  properties: Record<string, unknown>;
  screenX: number;
  screenY: number;
};

export const LAYER_KINDS = {
  COASTLINES: "coastlines",
  GRATICULES: "graticules",
  GRID: "grid",
  STREAMLINES: "streamlines",
  VOLUME: "volume",
  RGB: "rgb",
  TEXTURE: "texture",
  GEOJSON: "geojson",
  // "Maps and Masks"; it replaced the land/sea mask, hence its URL name.
  BASEMAP: "mask",
} as const;

export type TLayerKind = (typeof LAYER_KINDS)[keyof typeof LAYER_KINDS];

export const COASTLINE_RESOLUTIONS = {
  TEN_M: "10m",
  FIFTY_M: "50m",
} as const;

export type TCoastlineResolution =
  (typeof COASTLINE_RESOLUTIONS)[keyof typeof COASTLINE_RESOLUTIONS];

export const DEFAULT_COASTLINE_COLOR = "#ffffff";

export const GRATICULE_SPACINGS = {
  FIFTEEN_DEGREES: 15,
  THIRTY_DEGREES: 30,
} as const;

export type TGraticuleSpacing =
  (typeof GRATICULE_SPACINGS)[keyof typeof GRATICULE_SPACINGS];

export const BUILTIN_LAYER_IDS = {
  COASTLINES: "coastlines",
  GRATICULES: "graticules",
  GRID: "grid",
  STREAMLINES: "streamlines",
  VOLUME: "volume",
  RGB: "rgb",
  BASEMAP: "basemap",
} as const;

export const LAYER_OPACITY = {
  MIN: 0,
  MAX: 1,
  STEP: 0.05,
} as const;

// default opacity of GeoJSON layers, so the layers below stay readable
export const GEOJSON_LAYER_OPACITY = 0.35;

// diameter of GeoJSON points, in pixels
export const GEOJSON_POINT_SIZE = {
  MIN: 1,
  MAX: 32,
  STEP: 1,
  DEFAULT: 6,
} as const;

export type TGeoJsonLayerStyle = {
  // polygons and points
  fillColor: string;
  // lines and polygon outlines
  strokeColor: string;
  pointSize: number;
  // choropleth: when colorBy names a numeric feature property, polygons and
  // points take their colour from it through the colormap; rangeLow and
  // rangeHigh override the data range per side (undefined = from the data)
  colorBy?: string;
  colormap: TColorMap;
  rangeLow?: number;
  rangeHigh?: number;
};

export type TGeoJsonLayerError = {
  message: string;
  // a download may succeed the next time; data that cannot be drawn will not
  canRetry: boolean;
};

export const GEOJSON_LAYER_STYLE_DEFAULTS: TGeoJsonLayerStyle = {
  fillColor: "#3388ff",
  strokeColor: "#88ccff",
  pointSize: GEOJSON_POINT_SIZE.DEFAULT,
  colormap: "viridis",
};

export const STREAMLINE_LOADING_STAGES = {
  DATA: "Loading vector data",
  FIELD: "Preparing vector field",
  PATHS: "Computing streamlines",
} as const;

type TStreamlineLoadingStage =
  (typeof STREAMLINE_LOADING_STAGES)[keyof typeof STREAMLINE_LOADING_STAGES];

export type TLayerEntry = {
  id: string;
  kind: TLayerKind;
  name: string;
  visible: boolean;
  opacity: number;
  // land/sea cutout applied to texture layers
  maskMode: TLandSeaMaskMode;
  // GeoJSON layers only (their opacity applies to polygons and points)
  geojsonStyle?: TGeoJsonLayerStyle;
  // numeric feature properties offered for the choropleth; undefined while
  // the layer's data is still loading
  geojsonNumericProperties?: string[];
  // why the layer could not be loaded or drawn. It then has no data and
  // nothing is drawn, but it keeps its place in the stack and in the URL.
  geojsonError?: TGeoJsonLayerError;
  // where the layer was loaded from. Layers from a file have none and are
  // not written to the URL.
  geojsonSourceUrl?: string;
};

export function getGeoJsonStyle(layer: TLayerEntry) {
  return layer.geojsonStyle ?? GEOJSON_LAYER_STYLE_DEFAULTS;
}

export type TVolumeSelection = {
  variable: string;
  color: string;
  opacity: number;
};

function normalizeLayerOpacity(opacity: number) {
  if (!Number.isFinite(opacity)) {
    return LAYER_OPACITY.MAX;
  }
  if (opacity < LAYER_OPACITY.MIN) {
    return LAYER_OPACITY.MIN;
  }
  if (opacity > LAYER_OPACITY.MAX) {
    return LAYER_OPACITY.MAX;
  }
  return opacity;
}

export const BUILTIN_LAYER_NAMES = {
  [LAYER_KINDS.COASTLINES]: "Coastlines",
  [LAYER_KINDS.GRATICULES]: "Lat/Lon grid",
  [LAYER_KINDS.GRID]: "Data grid",
  [LAYER_KINDS.STREAMLINES]: "Flow streamlines",
  [LAYER_KINDS.VOLUME]: "Volume",
  [LAYER_KINDS.RGB]: "RGB composite",
  [LAYER_KINDS.BASEMAP]: "Maps and Masks",
} as const satisfies Record<
  Exclude<TLayerKind, typeof LAYER_KINDS.TEXTURE | typeof LAYER_KINDS.GEOJSON>,
  string
>;

type TBuiltinLayerKind = keyof typeof BUILTIN_LAYER_NAMES;
type TBuiltinLayerDefaults = Omit<TLayerEntry, "name" | "visible">;

const BUILTIN_LAYER_DEFAULTS: Record<TBuiltinLayerKind, TBuiltinLayerDefaults> =
  {
    [LAYER_KINDS.COASTLINES]: {
      id: BUILTIN_LAYER_IDS.COASTLINES,
      kind: LAYER_KINDS.COASTLINES,
      opacity: LAYER_OPACITY.MAX,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
    [LAYER_KINDS.GRATICULES]: {
      id: BUILTIN_LAYER_IDS.GRATICULES,
      kind: LAYER_KINDS.GRATICULES,
      opacity: LAYER_OPACITY.MAX,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
    [LAYER_KINDS.GRID]: {
      id: BUILTIN_LAYER_IDS.GRID,
      kind: LAYER_KINDS.GRID,
      opacity: LAYER_OPACITY.MAX,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
    [LAYER_KINDS.STREAMLINES]: {
      id: BUILTIN_LAYER_IDS.STREAMLINES,
      kind: LAYER_KINDS.STREAMLINES,
      opacity: 0.55,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
    [LAYER_KINDS.VOLUME]: {
      id: BUILTIN_LAYER_IDS.VOLUME,
      kind: LAYER_KINDS.VOLUME,
      opacity: LAYER_OPACITY.MAX,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
    [LAYER_KINDS.RGB]: {
      id: BUILTIN_LAYER_IDS.RGB,
      kind: LAYER_KINDS.RGB,
      opacity: LAYER_OPACITY.MAX,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
    [LAYER_KINDS.BASEMAP]: {
      id: BUILTIN_LAYER_IDS.BASEMAP,
      kind: LAYER_KINDS.BASEMAP,
      opacity: LAYER_OPACITY.MAX,
      maskMode: LAND_SEA_MASK_MODES.OFF,
    },
  };

const INITIAL_BUILTIN_LAYER_KINDS = [
  LAYER_KINDS.COASTLINES,
  LAYER_KINDS.GRID,
] as const satisfies readonly TBuiltinLayerKind[];

export function createBuiltinLayer(kind: TBuiltinLayerKind): TLayerEntry {
  return {
    ...BUILTIN_LAYER_DEFAULTS[kind],
    name: BUILTIN_LAYER_NAMES[kind],
    visible: true,
  };
}

export function createGeoJsonLayer(
  id: string,
  name: string,
  options: Partial<
    Pick<
      TLayerEntry,
      | "visible"
      | "opacity"
      | "geojsonStyle"
      | "geojsonNumericProperties"
      | "geojsonSourceUrl"
    >
  > = {}
): TLayerEntry {
  return {
    id,
    kind: LAYER_KINDS.GEOJSON,
    name,
    visible: true,
    opacity: GEOJSON_LAYER_OPACITY,
    maskMode: LAND_SEA_MASK_MODES.OFF,
    ...options,
    geojsonStyle: { ...GEOJSON_LAYER_STYLE_DEFAULTS, ...options.geojsonStyle },
  };
}

function initialLayerStack(): TLayerEntry[] {
  return INITIAL_BUILTIN_LAYER_KINDS.map(createBuiltinLayer);
}

export const useGlobeControlStore = defineStore("globeControl", {
  // eslint-disable-next-line max-lines-per-function
  state: () => {
    return {
      showCoastLines: true,
      showGraticules: false,
      showDistanceScale: false,
      coastlineResolution:
        COASTLINE_RESOLUTIONS.FIFTY_M as TCoastlineResolution,
      coastlineColor: DEFAULT_COASTLINE_COLOR,
      graticuleSpacing: GRATICULE_SPACINGS.THIRTY_DEGREES as TGraticuleSpacing,
      basemaps: undefined as TBasemapEntry[] | undefined,
      selectedBasemap: DEFAULT_BASEMAP as string,
      basemapOptions: { ...DEFAULT_BASEMAP_OPTIONS } as TBasemapOptions,
      varnameSelector: "-", // the varname currently selected in the dropdown
      varnameDisplay: "-", // the varname currently shown on the globe (will be updated after loading)
      loading: false,
      varinfo: undefined as TVarInfo | undefined, // info about a dataset coming directly from the data
      requestedDimRanges: null as TDimensionRange[] | null, // dimRanges of the step being loaded, set before its data is fetched
      requestedSpatialRanges: null as (TIndexRange[] | null)[] | null, // per dimension of requestedDimRanges: the indices read along a spatial one loaded by view; null where read whole. Set with requestedDimRanges
      selection: { low: 0, high: 0 } as TBounds, // all the knobs and buttons in GlobeControl which do not require a reload
      histogram: undefined as number[] | undefined, // selection-range histogram bins
      fullHistogram: undefined as number[] | undefined, // fixed histogram over full data range
      histogramSummary: undefined as THistogramSummary | undefined, // full-resolution (4096-bin) summary
      colormap: "viridis" as TColorMap,
      invertColormap: false,
      posterizeLevels: 0 as number,
      hideLowerBound: false,
      hideUpperBound: false,
      userBoundsLow: undefined as number | undefined,
      userBoundsHigh: undefined as number | undefined,
      dimSlidersValues: [] as (number | null)[],
      dimSlidersDisplay: [] as (number | null)[],
      isInitializingVariable: false,
      controlPanelVisible: true,
      datasetTitle: "" as string,
      projectionMode: PROJECTION_TYPES.NEARSIDE_PERSPECTIVE as TProjectionType,
      projectionCenter: { lat: 0, lon: 0 } as TProjectionCenter,
      isRotating: false,
      // compass direction of screen-up below the globe camera, as rendered
      bearing: 0,
      // whether the globe's view is locked north up
      northLocked: true,
      // the last request to turn the globe to a bearing, a new object each time
      bearingRequest: undefined as { bearing: number } | undefined,
      hoverEnabled: false,
      hoveredGridPoint: undefined as THoveredGridPoint | undefined,
      hoveredGeoJsonFeature: undefined as THoveredGeoJsonFeature | undefined,
      distanceScale: null as TDistanceScale | null,
      // ground metres one screen pixel covers below the camera, as rendered
      metersPerPixel: undefined as number | undefined,
      // lat/lon box of what the camera sees, refreshed while it moves
      viewFootprint: null as TViewFootprint | null,
      // the mounted grid loads only the part of a large level that is in
      // view, except the levels it found it has to load whole
      viewLoading: false,
      wholeLevels: [] as number[],
      basemapCatalogUrl: undefined as string | undefined,
      catalogUrl: undefined as string | undefined,
      catalogData: undefined as TCatalog | undefined,
      // multi-resolution datasets: the level every consumer reads, and
      // whether the camera picks it (a manual pick turns that off)
      selectedLevel: 0 as number,
      levelAuto: true,
      // load the selected level whole rather than the part in view
      levelWhole: false,
      // whether every level shares the coarsest level's colour range and
      // histogram (right for a mean, e.g. elevation) or each level takes its
      // own (right for a sum, e.g. a count, which grows 4x per level): the
      // user's choice, kept across variables until another dataset opens;
      // undefined follows the variable shown (see sharesLevelRange)
      levelRangeShared: undefined as boolean | undefined,
      // ── Live datasets ──────────────────────────────────────────────
      // A live dataset exposes only the currently-available timestep and is
      // followed automatically by polling the store's timestep endpoints.
      live: false, // whether the current dataset is a live dataset
      livePaused: false, // user paused auto-following the newest timestep
      liveConnected: false, // whether the long-poll is currently connected
      liveTimestep: undefined as number | undefined, // latest known live index
      // layer panel stack, ordered top → bottom; order determines render order
      layerStack: initialLayerStack(),
      // incremented to request a GeoTIFF image-layer export of the current grid
      gridExportRequest: 0 as number,
      gridExportLoading: false,
      streamlineAvailable: false,
      streamlineIncompatibility: undefined as string | undefined,
      streamlineLoading: false,
      streamlineProgress: undefined as number | undefined,
      streamlineLoadingStage:
        STREAMLINE_LOADING_STAGES.DATA as TStreamlineLoadingStage,
      streamlinePair: undefined as TVectorVariablePair | undefined,
      streamlineSelection: {
        automatic: true,
      } as TVectorVariableSelection,
      streamlineLevelInfo: undefined as TStreamlineLevelInfo | undefined,
      streamlineLevelIndex: 0,
      streamlineSelectionRevision: 0,
      streamlineMagnitudeRequested: false,
      streamlineMagnitudeDisplayed: false,
      streamlineMagnitudeInfo: undefined as TVectorMagnitudeInfo | undefined,
      streamlineMagnitudeDerivable: false,
      streamlineScalarRevision: 0,
      // will get incremented each time a new dataset OR a new variable in the
      // same dataset is loaded; used to trigger reactivity in child components
      // that need to reload data when the variable changes
      // if the value is even, the change is a new dataset; if odd, it's a
      // variable change within the same dataset
      newDatasetSignifier: 0 as number,
      volumeSelections: [] as TVolumeSelection[],
      volumeLoading: false,
      volumeProgress: undefined as number | undefined,
      volumeAvailable: false,
      rgbSettings: createDefaultRgbSettings() as TRgbSettings,
      // set by the grids that can draw an RGB composite
      rgbAvailable: false,
      rgbLoading: false,
      // range of the loaded channels, used while no range is set
      rgbDataBounds: undefined as TRgbBounds | undefined,
    };
  },
  getters: {
    // Tile providers require their attribution to be visible on the map.
    basemapAttribution(state): string | undefined {
      const visible = state.layerStack.some(
        (layer) => layer.kind === LAYER_KINDS.BASEMAP && layer.visible
      );
      return visible
        ? state.basemaps?.find((entry) => entry.id === state.selectedBasemap)
            ?.attribution
        : undefined;
    },
  },
  actions: {
    applyProjectionParams({
      paramProjection,
      paramLat,
      paramLon,
    }: {
      paramProjection?: string;
      paramLat?: string;
      paramLon?: string;
    }) {
      const projection = Object.values(PROJECTION_TYPES).find(
        (mode) => mode === paramProjection
      );
      if (projection) {
        this.projectionMode = projection;
      }
      if (paramLat || paramLon) {
        this.projectionCenter = {
          lat: clampFiniteOrZero(parseFloat(paramLat ?? "0"), -90, 90),
          lon: clampFiniteOrZero(parseFloat(paramLon ?? "0"), -180, 180),
        };
      }
    },
    signifyDatasetChange() {
      if (this.newDatasetSignifier % 2 === 0) {
        this.newDatasetSignifier += 2;
      } else {
        this.newDatasetSignifier += 1;
      }
      this.resetStreamlineSelection();
      this.volumeSelections = [];
      this.volumeLoading = false;
      this.volumeProgress = undefined;
    },
    signifyVariableChange() {
      if (this.newDatasetSignifier % 2 === 0) {
        this.newDatasetSignifier += 1;
      } else {
        this.newDatasetSignifier += 2;
      }
    },
    selectVariable(varname: string) {
      if (this.varnameSelector === varname) {
        return;
      }
      this.startLoading();
      this.varnameSelector = varname;
      this.signifyVariableChange();
    },
    selectLevel(index: number, manual = true) {
      if (manual) {
        this.levelAuto = false;
      }
      if (this.selectedLevel !== index) {
        this.selectedLevel = index;
      }
    },
    setLevelAuto(auto: boolean) {
      this.levelAuto = auto;
    },
    setLevelWhole(whole: boolean) {
      this.levelWhole = whole;
    },
    // Whether the levels share one colour range: as the user chose, else
    // unless the variable on screen sums over its cells.
    sharesLevelRange(attrs?: Record<string, unknown>) {
      return (
        this.levelRangeShared ?? !sumsOverCells(attrs ?? this.varinfo?.attrs)
      );
    },
    // A choice equal to the variable's default is left to the default.
    setLevelRangeShared(shared: boolean) {
      this.levelRangeShared =
        shared === !sumsOverCells(this.varinfo?.attrs) ? undefined : shared;
    },
    isNewDataset(): boolean {
      return this.newDatasetSignifier % 2 === 0;
    },
    toggleRotating() {
      this.isRotating = !this.isRotating;
    },
    setLive(live: boolean) {
      this.live = live;
      if (!live) {
        this.livePaused = false;
        this.liveConnected = false;
        this.liveTimestep = undefined;
      }
    },
    toggleLivePaused() {
      this.livePaused = !this.livePaused;
    },
    setLiveConnected(connected: boolean) {
      this.liveConnected = connected;
    },
    setLiveTimestep(timestep: number) {
      this.liveTimestep = timestep;
    },
    toggleHoverEnabled() {
      this.hoverEnabled = !this.hoverEnabled;
      if (!this.hoverEnabled) {
        this.clearHoveredGridPoint();
      }
    },
    toggleCoastLines() {
      this.showCoastLines = !this.showCoastLines;
    },
    toggleGraticules() {
      this.showGraticules = !this.showGraticules;
    },
    startLoading() {
      this.loading = true;
      this.hoveredGridPoint = undefined;
    },
    stopLoading(updateDisplay = true) {
      this.loading = false;
      if (!updateDisplay) {
        return;
      }
      this.varnameDisplay = this.varnameSelector;
      for (let i = 0; i < this.dimSlidersValues.length; i++) {
        this.dimSlidersDisplay[i] = this.dimSlidersValues[i];
      }
    },
    updateVarInfo(varinfo: TVarInfo, indices: number[]) {
      const sliderValuesChanged =
        indices.length !== this.dimSlidersValues.length ||
        indices.some((index, i) => index !== this.dimSlidersValues[i]);
      if (sliderValuesChanged) {
        this.isInitializingVariable = true;
        this.dimSlidersValues = indices;
        this.dimSlidersDisplay = indices;
      }

      this.varinfo = varinfo;
    },
    updateLowUserBound(low: number | string | undefined) {
      if (typeof low === "string") {
        if (low.trim() === "") {
          low = undefined;
        } else {
          low = parseFloat(low);
        }
      }
      this.userBoundsLow = low;
    },
    updateHighUserBound(high: number | string | undefined) {
      if (typeof high === "string") {
        if (high.trim() === "") {
          high = undefined;
        } else {
          high = parseFloat(high);
        }
      }
      this.userBoundsHigh = high;
    },
    resetUserBounds() {
      this.userBoundsLow = undefined;
      this.userBoundsHigh = undefined;
    },
    updateBounds(bounds: TBounds) {
      this.selection = bounds;
    },
    updateBasemaps(basemaps: TBasemapEntry[]) {
      this.basemaps = basemaps;
    },
    updateHistogram(histogram: number[] | undefined) {
      this.histogram = histogram;
    },
    updateFullHistogram(histogram: number[] | undefined) {
      this.fullHistogram = histogram;
    },
    updateHistogramSummary(summary: THistogramSummary | undefined) {
      this.histogramSummary = summary;
    },
    setControlPanelVisible(visible: boolean) {
      this.controlPanelVisible = visible;
    },
    addTextureLayer(id: string, name: string, visible = true) {
      // insert at the top of the stack
      this.layerStack.unshift({
        id,
        kind: LAYER_KINDS.TEXTURE,
        name,
        visible,
        opacity: LAYER_OPACITY.MAX,
        maskMode: LAND_SEA_MASK_MODES.OFF,
      });
    },
    // The collection itself is kept in geojsonLayerData.ts under the id.
    addGeoJsonLayer(layer: TLayerEntry) {
      // insert at the top of the stack
      this.layerStack.unshift(layer);
    },
    setGeoJsonLayerLoaded(id: string, numericProperties: string[]) {
      const layer = this.layerStack.find((entry) => entry.id === id);
      if (layer?.kind === LAYER_KINDS.GEOJSON) {
        layer.geojsonNumericProperties = numericProperties;
        layer.geojsonError = undefined;
      }
    },
    /** Without an error the layer counts as loading again. */
    setGeoJsonLayerError(id: string, error: TGeoJsonLayerError | undefined) {
      const layer = this.layerStack.find((entry) => entry.id === id);
      if (layer?.kind === LAYER_KINDS.GEOJSON) {
        layer.geojsonNumericProperties = undefined;
        layer.geojsonError = error;
      }
    },
    updateGeoJsonLayerStyle(id: string, patch: Partial<TGeoJsonLayerStyle>) {
      const layer = this.layerStack.find((entry) => entry.id === id);
      if (layer?.kind === LAYER_KINDS.GEOJSON) {
        layer.geojsonStyle = {
          ...GEOJSON_LAYER_STYLE_DEFAULTS,
          ...layer.geojsonStyle,
          ...patch,
        };
      }
    },
    removeLayer(id: string) {
      this.layerStack = this.layerStack.filter((layer) => layer.id !== id);
      deleteGeoJsonLayerData(id);
    },
    restoreBuiltinLayer(kind: TLayerKind) {
      if (
        kind === LAYER_KINDS.TEXTURE ||
        kind === LAYER_KINDS.GEOJSON ||
        this.layerStack.some((layer) => layer.kind === kind)
      ) {
        return;
      }
      this.layerStack.unshift(createBuiltinLayer(kind));
      if (kind === LAYER_KINDS.BASEMAP) {
        this.basemapOptions = { ...DEFAULT_BASEMAP_OPTIONS };
      }
    },
    updateTextureLayer(
      id: string,
      patch: Partial<Pick<TLayerEntry, "visible" | "maskMode">>
    ) {
      const layer = this.layerStack.find((entry) => entry.id === id);
      if (layer) {
        Object.assign(layer, patch);
      }
    },
    updateLayerOpacity(id: string, opacity: number) {
      const layer = this.layerStack.find((entry) => entry.id === id);
      if (layer) {
        layer.opacity = normalizeLayerOpacity(opacity);
      }
    },
    toggleLayerVisibility(id: string) {
      const layer = this.layerStack.find((entry) => entry.id === id);
      if (layer) {
        if (id === BUILTIN_LAYER_IDS.STREAMLINES) {
          this.setStreamlineLayerEnabled(!layer.visible);
        } else {
          layer.visible = !layer.visible;
        }
      }
    },
    setBasemapLayerEnabled(enabled: boolean) {
      if (enabled) {
        this.restoreBuiltinLayer(LAYER_KINDS.BASEMAP);
      }
      const layer = this.layerStack.find(
        (entry) => entry.id === BUILTIN_LAYER_IDS.BASEMAP
      );
      if (layer) {
        layer.visible = enabled;
      }
    },
    isStreamlineLayerEnabled() {
      return Boolean(
        this.layerStack.find(
          (entry) => entry.id === BUILTIN_LAYER_IDS.STREAMLINES
        )?.visible
      );
    },
    setStreamlineLayerEnabled(enabled: boolean) {
      if (enabled) {
        this.restoreBuiltinLayer(LAYER_KINDS.STREAMLINES);
      }
      const layer = this.layerStack.find(
        (entry) => entry.id === BUILTIN_LAYER_IDS.STREAMLINES
      );
      if (layer) {
        layer.visible = enabled;
        if (!enabled) {
          this.setStreamlineMagnitudeDisplayed(false);
        }
      }
    },
    // Whether a large level is loaded as the part in view rather than whole.
    // Streamlines, volumes and "Load whole level" read the whole level.
    loadsLevelByView(level: number) {
      return (
        this.viewLoading &&
        !this.levelWhole &&
        !this.wholeLevels.includes(level) &&
        !this.isStreamlineLayerEnabled() &&
        !this.isVolumeLayerEnabled()
      );
    },
    isVolumeLayerEnabled() {
      return Boolean(
        this.layerStack.find((entry) => entry.id === BUILTIN_LAYER_IDS.VOLUME)
          ?.visible
      );
    },
    setVolumeLayerEnabled(enabled: boolean) {
      if (enabled) {
        this.restoreBuiltinLayer(LAYER_KINDS.VOLUME);
      }
      const layer = this.layerStack.find(
        (entry) => entry.id === BUILTIN_LAYER_IDS.VOLUME
      );
      if (layer) {
        layer.visible = enabled;
      }
    },
    isRgbLayerEnabled() {
      return Boolean(
        this.layerStack.find((entry) => entry.id === BUILTIN_LAYER_IDS.RGB)
          ?.visible
      );
    },
    setRgbLayerEnabled(enabled: boolean) {
      if (enabled) {
        this.restoreBuiltinLayer(LAYER_KINDS.RGB);
      }
      const layer = this.layerStack.find(
        (entry) => entry.id === BUILTIN_LAYER_IDS.RGB
      );
      if (layer) {
        layer.visible = enabled;
      }
    },
    updateRgbSettings(patch: Partial<TRgbSettings>) {
      this.rgbSettings = { ...this.rgbSettings, ...patch };
    },
    setVolumeSelections(selections: TVolumeSelection[]) {
      this.volumeSelections = selections
        .slice(0, MAX_VOLUME_CHANNEL_COUNT)
        .map((selection) => ({
          variable: selection.variable,
          color: selection.color,
          opacity: normalizeLayerOpacity(selection.opacity),
        }));
    },
    // moves the entry so it ends up at index `toIndex` of the resulting array
    moveLayer(id: string, toIndex: number) {
      const fromIndex = this.layerStack.findIndex((entry) => entry.id === id);
      if (fromIndex === -1) {
        return;
      }
      const [entry] = this.layerStack.splice(fromIndex, 1);
      const clamped = clamp(toIndex, 0, this.layerStack.length);
      this.layerStack.splice(clamped, 0, entry);
    },
    requestGridExport() {
      this.gridExportRequest++;
    },
    /** Turn the globe's view about its centre until `bearing` is up. */
    requestBearing(bearing: number) {
      this.bearingRequest = { bearing };
    },
    requestNorthReset() {
      this.requestBearing(0);
    },
    /** Turn the globe's view north up and lock it so, or let it turn again. */
    toggleNorthLock() {
      this.northLocked = !this.northLocked;
      if (this.northLocked) {
        this.requestNorthReset();
      }
    },
    setStreamlinePair(pair?: TVectorVariablePair) {
      this.streamlinePair = pair;
      this.streamlineAvailable = pair !== undefined;
      this.streamlineIncompatibility = undefined;
    },
    setStreamlineSelection(selection: TVectorVariableSelection) {
      const previous = this.streamlineSelection;
      if (
        previous.automatic === selection.automatic &&
        previous.u === selection.u &&
        previous.v === selection.v
      ) {
        return;
      }
      this.streamlineSelection = selection;
      this.streamlineIncompatibility = undefined;
      this.streamlineLevelInfo = undefined;
      this.streamlineLevelIndex = 0;
      this.streamlineSelectionRevision++;
    },
    setStreamlineLevelInfo(info?: TStreamlineLevelInfo) {
      const previous = this.streamlineLevelInfo;
      const sameLevelAxis = Boolean(
        previous && info && levelAxesAreIdentical(previous, info)
      );
      if (sameLevelAxis || (!previous && !info)) {
        return;
      }
      this.streamlineLevelInfo = info;
      this.streamlineLevelIndex = 0;
    },
    setStreamlineLevelIndex(index: number, refresh = true) {
      const maximum = Math.max(
        0,
        (this.streamlineLevelInfo?.values.length ?? 1) - 1
      );
      const nextIndex = clamp(Math.trunc(index), 0, maximum);
      if (this.streamlineLevelIndex === nextIndex) {
        return;
      }
      this.streamlineLevelIndex = nextIndex;
      if (refresh) {
        this.streamlineSelectionRevision++;
      }
    },
    setStreamlineMagnitudeDisplayed(displayed: boolean, refresh = false) {
      this.streamlineMagnitudeRequested = displayed;
      if (this.streamlineMagnitudeDisplayed === displayed) {
        return;
      }
      this.streamlineMagnitudeDisplayed = displayed;
      if (refresh) {
        this.streamlineScalarRevision++;
      }
    },
    setStreamlineMagnitudeInfo(info?: TVectorMagnitudeInfo, derivable = false) {
      this.streamlineMagnitudeInfo = info
        ? {
            standardName: info.standardName,
            longName: info.longName,
            units: info.units,
          }
        : undefined;
      this.streamlineMagnitudeDerivable = Boolean(info && derivable);
      const shouldDisplay =
        this.streamlineMagnitudeRequested && this.streamlineMagnitudeDerivable;
      if (this.streamlineMagnitudeDisplayed === shouldDisplay) {
        return;
      }
      this.streamlineMagnitudeDisplayed = shouldDisplay;
      if (!shouldDisplay && this.varnameDisplay !== this.varnameSelector) {
        this.streamlineScalarRevision++;
      }
    },
    resetStreamlineSelection() {
      this.streamlinePair = undefined;
      this.streamlineAvailable = false;
      this.streamlineIncompatibility = undefined;
      this.streamlineLevelInfo = undefined;
      this.streamlineLevelIndex = 0;
      this.setStreamlineSelection({ automatic: true });
    },
    setHoveredGridPoint(point: THoveredGridPoint) {
      this.hoveredGridPoint = point;
    },
    clearHoveredGridPoint() {
      this.hoveredGridPoint = undefined;
    },
    setHoveredGeoJsonFeature(feature: THoveredGeoJsonFeature | undefined) {
      this.hoveredGeoJsonFeature = feature;
    },
    resetExcept(keysToKeep: (keyof typeof this.$state)[] = []) {
      const state = this as Record<keyof typeof this.$state, unknown>;
      const saved = Object.fromEntries(
        keysToKeep.map((k) => {
          const val = state[k];
          return [
            k,
            val !== null && typeof val === "object"
              ? JSON.parse(JSON.stringify(val))
              : val,
          ];
        })
      );
      this.$reset();
      this.$patch(saved);
    },
  },
});

export type TGlobeControlStoreKeys = keyof ReturnType<
  typeof useGlobeControlStore
>["$state"];
