<script lang="ts" setup>
import { useEventListener } from "@vueuse/core";
import { storeToRefs } from "pinia";
import { computed, nextTick, onMounted, ref, watch, type Ref } from "vue";

import type {
  TModelInfo,
  TSnapshotOptions,
  TSources,
} from "../lib/types/GlobeTypes.ts";

import { getCameraDistanceForVerticalSpan } from "@/lib/camera/cameraSettings.ts";
import {
  getGridType,
  GRID_TYPES,
  type T_GRID_TYPES,
} from "@/lib/data/gridTypeDetector.ts";
import { withStoreXsrfToken } from "@/lib/data/icechunkStore.ts";
import {
  currentLevel,
  followVariable,
  isSameVariable,
  levelOfVariable,
} from "@/lib/data/levels.ts";
import {
  fetchCurrentTimestep,
  liveStoreBaseUrl,
} from "@/lib/data/liveTimestep.ts";
import {
  getLocalNetCDF,
  isLocalNetCDFSource,
  isRemoteNetCDFSource,
} from "@/lib/data/localNetCDF.ts";
import { isLocalZarrSource } from "@/lib/data/localZarr.ts";
import { MetadataJsonError } from "@/lib/data/metadataJson.ts";
import {
  indexFromIndex,
  indexFromNetCDF,
  indexFromZarr,
} from "@/lib/data/sourceIndexing.ts";
import { splitSourceType, withSourceType } from "@/lib/data/sourceType.ts";
import { getDefaultRange } from "@/lib/data/variableDecoding.ts";
import { ZarrDataManager } from "@/lib/data/ZarrDataManager.ts";
import { isSupportedGeoJsonLayerFile } from "@/lib/layers/geojsonLayerFormats.ts";
import { loadTextures } from "@/lib/layers/textureStore.ts";
import { PROJECTION_TYPES, clamp } from "@/lib/projection/projectionUtils.ts";
import {
  availableColormaps,
  type TColorMap,
} from "@/lib/shaders/colormapShaders.ts";
import { PresenterRole } from "@/lib/types/presenterSync.ts";
import {
  parseLayersParam,
  type TLayerUrlEntry,
} from "@/store/layerUrlState.ts";
import { useUrlParameterStore } from "@/store/paramStore.ts";
import {
  createBuiltinLayer,
  LAYER_KINDS,
  LAYER_OPACITY,
  useGlobeControlStore,
} from "@/store/store.ts";
import { useLevelSelection } from "@/store/useLevelSelection.ts";
import { useLiveTimestep } from "@/store/useLiveTimestep.ts";
import {
  usePresenterSync,
  isDisplayMode,
  isPresenterActive,
  waitForLocalSource,
} from "@/store/usePresenterSync.ts";
import { useUrlSync } from "@/store/useUrlSync.ts";
import Toast from "@/ui/common/Toast.vue";
import {
  geoJsonLayerFromUrlEntry,
  useGeoJsonLayers,
} from "@/ui/common/useGeoJsonLayers.ts";
import { useLog } from "@/ui/common/useLog.ts";
import { isMobileDevice } from "@/ui/common/viewConstants.ts";
import type { TCameraState } from "@/ui/grids/composables/useGridCameraState.ts";
import GridCurvilinear from "@/ui/grids/Curvilinear.vue";
import GridGaussianReduced from "@/ui/grids/GaussianReduced.vue";
import GridHealpix from "@/ui/grids/Healpix.vue";
import GridIrregular from "@/ui/grids/Irregular.vue";
import GridIrregularDelaunay from "@/ui/grids/IrregularDelaunay.vue";
import GridRegular from "@/ui/grids/Regular.vue";
import GridTriangular from "@/ui/grids/Triangular.vue";
import AboutView from "@/ui/overlays/AboutModal.vue";
import BasemapAttribution from "@/ui/overlays/BasemapAttribution.vue";
import {
  isAnimationPlaying,
  stopAnimation,
  toggleTimeAnimation,
} from "@/ui/overlays/controls/useTimeAnimation.ts";
import GlobeControls from "@/ui/overlays/Controls.vue";
import DistanceScale from "@/ui/overlays/DistanceScale.vue";
import GeoJsonHoverReadout from "@/ui/overlays/GeoJsonHoverReadout.vue";
import GeoJsonLegend from "@/ui/overlays/GeoJsonLegend.vue";
import HoverReadout from "@/ui/overlays/HoverReadout.vue";
import InfoPanel from "@/ui/overlays/InfoPanel.vue";

const props = defineProps<{ src: string }>();

useUrlSync();
const { logError } = useLog();
const { addGeoJsonLayerFromFile, applyGeoJsonLayersParam, loadGeoJsonLayers } =
  useGeoJsonLayers();
const store = useGlobeControlStore();
const urlParameterStore = useUrlParameterStore();

// ── Presenter Mode ──────────────────────────────────────────────────────
// A display picking its own level takes the controller's variable onto it.
const { openDisplayWindow, toggleDisplayWindow, enterDisplayMode } =
  usePresenterSync((varname) =>
    store.levelAuto && datasources.value
      ? followVariable(
          datasources.value.levels,
          varname,
          datasources.value.selectedLevel ?? 0
        )
      : varname
  );

// Detect ?mode=display in the URL and activate display mode
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get("mode") === PresenterRole.DISPLAY) {
  enterDisplayMode();
  store.setControlPanelVisible(false);

  // In display mode, Controls.vue is not rendered, so we must initialise
  // projection settings from URL params here (Controls normally does this).
  const proj = urlParameterStore.paramProjection;
  if (
    proj &&
    Object.values(PROJECTION_TYPES).includes(
      proj as typeof store.projectionMode
    )
  ) {
    store.projectionMode = proj as typeof store.projectionMode;
  }
  if (urlParameterStore.paramLat || urlParameterStore.paramLon) {
    const lat = parseFloat(urlParameterStore.paramLat ?? "0");
    const lon = parseFloat(urlParameterStore.paramLon ?? "0");
    store.projectionCenter = {
      lat: clamp(lat, -90, 90),
      lon: clamp(lon, -180, 180),
    };
  }
}

const { varnameSelector, loading, colormap, invertColormap } =
  storeToRefs(store);

const {
  paramVarname,
  paramGridType,
  paramDistractionFree,
  paramLive,
  paramLayers,
  paramLevelAuto,
  paramLevelWhole,
  paramLevelShared,
} = storeToRefs(urlParameterStore);

type TGlobeHandle = {
  makeSnapshot: (options: TSnapshotOptions) => void;
  toggleRotate: () => void;
  applyCameraPreset: (state: TCameraState) => void;
};

type TControlsHandle = {
  initForDataset: () => void;
};

const HYPERGLOBE_CAMERA_PRESET: TCameraState = {
  // Preserve the preset's established framing for the app's default vertical FOV.
  position: [0, 0, getCameraDistanceForVerticalSpan(4.33)],
  quaternion: [0, 0, 0, 1],
};

const globe: Ref<TGlobeHandle | null> = ref(null);
const controls: Ref<TControlsHandle | null> = ref(null);
const distractionFree = ref(false);
const hyperglobeModeActive = ref(false);
const panelVisibleBeforeDistractionFree = ref(true);
const globeKey = ref(0);
const isInitialized = ref(false);
const sourceValid = ref(false);
const datasources: Ref<TSources | undefined> = ref(undefined);
const detectedGridType: Ref<T_GRID_TYPES | undefined> = ref(undefined);
const infoPanelOpen = ref(false);
const canvasWrapper: Ref<HTMLDivElement | undefined> = ref(undefined);

// Auto-follow the newest timestep of a live dataset (see useLiveTimestep).
useLiveTimestep(datasources);
// Pick the level of a multi-resolution dataset from the camera (see useLevelSelection).
// A level switch swaps the datasource the grid reads. The grid stays mounted
// and reloads the level in place (see useGridDataLoader), so the camera keeps
// moving and the previous level stays on screen until the next one is ready.
// Only a level on another grid type remounts.
const { pickLevel, selectVariableLevel } = useLevelSelection(
  datasources,
  () => ({
    width: canvasWrapper.value?.clientWidth || window.innerWidth,
    height: canvasWrapper.value?.clientHeight || window.innerHeight,
  }),
  async () => {
    if (isInitialized.value) {
      await setGridType();
    }
  }
);

const distractionFreeFromUrl = paramDistractionFree.value === "true";

if (distractionFreeFromUrl && !isDisplayMode.value) {
  distractionFree.value = true;
  store.setControlPanelVisible(false);
}

const activeGridType = computed(() => {
  const detected = detectedGridType.value;
  if (!detected) {
    return undefined;
  }
  if (paramGridType.value) {
    return paramGridType.value as T_GRID_TYPES;
  } else {
    return detected;
  }
});

const modelInfo = computed(() => {
  if (datasources.value === undefined) {
    return undefined;
  } else {
    return {
      title: datasources.value.name,
      vars: currentLevel(datasources.value).datasources,
      defaultVar: datasources.value.default_var,
      colormaps: Object.keys(availableColormaps) as TColorMap[],
      levels: datasources.value.levels,
    } as TModelInfo;
  }
});

const currentGlobeComponent = computed(() => {
  const gridMapping = {
    [GRID_TYPES.HEALPIX]: GridHealpix,
    [GRID_TYPES.REGULAR]: GridRegular,
    [GRID_TYPES.REGULAR_ROTATED]: GridRegular,
    [GRID_TYPES.TRIANGULAR]: GridTriangular,
    [GRID_TYPES.GAUSSIAN_REDUCED]: GridGaussianReduced,
    [GRID_TYPES.IRREGULAR]: GridIrregular,
    [GRID_TYPES.IRREGULAR_DELAUNAY]: GridIrregularDelaunay,
    [GRID_TYPES.CURVILINEAR]: GridCurvilinear,
  };

  return gridMapping[activeGridType.value as keyof typeof gridMapping];
});

let gridTypeUpdateId = 0;
let sourceUpdateId = 0;

async function setGridType(forceRerender = false) {
  const updateId = ++gridTypeUpdateId;
  const previousGridType = detectedGridType.value;
  const localGridType = await getGridType(
    sourceValid.value,
    varnameSelector.value,
    // the level the varname is on, should another be picked meanwhile
    datasources.value && { ...datasources.value },
    logError
  );
  if (updateId !== gridTypeUpdateId) {
    return;
  }
  detectedGridType.value = localGridType;
  if (localGridType === GRID_TYPES.ERROR) {
    store.stopLoading();
  }
  if (forceRerender || localGridType !== previousGridType) {
    globeKey.value += 1;
  }
}

watch(
  () => props.src,
  async () => {
    await loadCurrentSource();
  }
);

watch(
  () => varnameSelector.value,
  async (varname, oldVarname) => {
    if (
      !isInitialized.value ||
      !varname ||
      varname === "-" ||
      varname === oldVarname
    ) {
      return;
    }
    // A varname from the presenter may name another level.
    selectVariableLevel(varname);
    if (
      datasources.value &&
      isSameVariable(datasources.value.levels, oldVarname, varname)
    ) {
      // the same variable on another level: the grid reloads it in place
      return;
    }
    store.startLoading();
    detectedGridType.value = undefined;
    await setGridType(true);
  }
);

function prepareDefaults(src: string, index: TSources) {
  if (src === props.src) {
    datasources.value = index;
    // Store dataset title for snapshot overlay
    store.datasetTitle = index.name ?? "";
  }
  const validVars = Object.keys(modelInfo.value!.vars).filter((varname) => {
    const varinfo = modelInfo.value!.vars[varname];
    return !varinfo.hidden;
  });
  // a bare name from an older link of a pyramid: the variable on its level
  const levelPath = currentLevel(index).path;
  const linked =
    levelPath !== undefined &&
    paramVarname.value !== undefined &&
    !(paramVarname.value in modelInfo.value!.vars) &&
    `${levelPath}/${paramVarname.value}` in modelInfo.value!.vars
      ? `${levelPath}/${paramVarname.value}`
      : paramVarname.value;
  varnameSelector.value =
    linked ?? modelInfo.value!.defaultVar ?? validVars[0] ?? "-";
  // A level-prefixed varname opens on its level; picking stays as the link
  // says, but only a varname that names its level can keep one.
  store.levelAuto =
    paramLevelAuto.value !== "false" ||
    levelOfVariable(index.levels, varnameSelector.value) === undefined;
  selectVariableLevel(varnameSelector.value);
  store.levelWhole = paramLevelWhole.value === "true";
  store.northLocked = urlParameterStore.paramNorthLock !== "false";
  // a value other than true or false leaves it to the default
  store.levelRangeShared =
    paramLevelShared.value === "true" || paramLevelShared.value === "false"
      ? paramLevelShared.value === "true"
      : undefined;

  if (
    datasources.value &&
    varnameSelector.value in currentLevel(datasources.value).datasources
  ) {
    const variableDefaults = currentLevel(datasources.value).datasources[
      varnameSelector.value
    ];
    if (variableDefaults.default_colormap) {
      colormap.value = variableDefaults.default_colormap.name;
      if (Object.hasOwn(variableDefaults.default_colormap, "inverted")) {
        invertColormap.value = variableDefaults.default_colormap.inverted;
      }
    }
    const defaultRange = getDefaultRange(variableDefaults);
    if (defaultRange) {
      store.updateBounds(defaultRange);
    }
  }
}

function resetForSourceChange(resetStore: boolean) {
  isInitialized.value = false;
  gridTypeUpdateId += 1;
  detectedGridType.value = undefined;
  datasources.value = undefined;
  // GeoJSON layers from files cannot be loaded again, so they survive
  const geoJsonFileLayers = store.layerStack.filter(
    (layer) => layer.kind === LAYER_KINDS.GEOJSON && !layer.geojsonSourceUrl
  );

  if (resetStore) {
    if (isDisplayMode.value || isPresenterActive.value) {
      // In display/presenter mode we want to preserve some state across source changes
      store.resetExcept([
        "projectionMode",
        "projectionCenter",
        "catalogData",
        "catalogUrl",
        "basemaps",
        "basemapCatalogUrl",
        "selectedBasemap",
        "controlPanelVisible",
        "layerStack",
      ]);
    } else {
      store.resetExcept([
        "catalogData",
        "catalogUrl",
        "basemaps",
        "basemapCatalogUrl",
        "controlPanelVisible",
      ]);
      store.layerStack.unshift(...geoJsonFileLayers);
    }
  }

  // stop loading is handled in the grid components after data load
  store.startLoading();
}

async function initControlsFromSource() {
  await nextTick();
  controls.value?.initForDataset();
}

function findLayerParam<K extends TLayerUrlEntry["kind"]>(
  entries: TLayerUrlEntry[],
  kind: K
) {
  return entries.find((entry) => entry.kind === kind) as
    Extract<TLayerUrlEntry, { kind: K }> | undefined;
}

// Built-in layers and GeoJSON layers with a URL come from the `layers`
// parameter; texture layers and GeoJSON layers from files already in the
// stack stay on top.
function initLayersFromParams() {
  const entries = parseLayersParam(paramLayers.value);
  store.layerStack = [
    ...store.layerStack.filter(
      (layer) =>
        layer.kind === LAYER_KINDS.TEXTURE ||
        (layer.kind === LAYER_KINDS.GEOJSON && !layer.geojsonSourceUrl)
    ),
    ...entries.map((entry) =>
      entry.kind === LAYER_KINDS.GEOJSON
        ? geoJsonLayerFromUrlEntry(entry)
        : {
            ...createBuiltinLayer(entry.kind),
            visible: entry.visible,
            opacity: "opacity" in entry ? entry.opacity : LAYER_OPACITY.MAX,
          }
    ),
  ];
  loadGeoJsonLayers();

  const coastlines = findLayerParam(entries, LAYER_KINDS.COASTLINES);
  store.showCoastLines = coastlines?.visible ?? false;
  if (coastlines) {
    store.coastlineResolution = coastlines.resolution;
    store.coastlineColor = coastlines.color;
  }

  const graticules = findLayerParam(entries, LAYER_KINDS.GRATICULES);
  store.showGraticules = graticules?.visible ?? false;
  if (graticules) {
    store.graticuleSpacing = graticules.spacing;
  }

  const grid = findLayerParam(entries, LAYER_KINDS.GRID);
  if (grid) {
    store.pointSizeScale = grid.pointSizeScale;
    store.pointDensityScaling = grid.pointDensityScaling;
  }

  const basemap = findLayerParam(entries, LAYER_KINDS.BASEMAP);
  if (basemap) {
    store.selectedBasemap = basemap.provider;
    store.basemapOptions = basemap.options;
  }
  initDatasetLayersFromParams(entries);
}

// Variables unknown to this dataset fall back to the automatic pair or are
// dropped from the volume.
function initDatasetLayersFromParams(entries: TLayerUrlEntry[]) {
  const vars = modelInfo.value?.vars ?? {};
  const streamlines = findLayerParam(entries, LAYER_KINDS.STREAMLINES);
  if (streamlines) {
    if (
      streamlines.u &&
      streamlines.v &&
      streamlines.u in vars &&
      streamlines.v in vars
    ) {
      store.setStreamlineSelection({
        automatic: false,
        u: streamlines.u,
        v: streamlines.v,
      });
    }
    store.setStreamlineMagnitudeDisplayed(
      streamlines.visible && streamlines.magnitude
    );
  }

  const rgb = findLayerParam(entries, LAYER_KINDS.RGB);
  if (rgb) {
    store.updateRgbSettings(rgb.settings);
  }

  const volume = findLayerParam(entries, LAYER_KINDS.VOLUME);
  if (volume) {
    store.setVolumeSelections(
      volume.selections.filter((selection) => selection.variable in vars)
    );
  }
}

// Stored texture layers are added on top of the stack, hidden.
async function restoreStoredTextureLayers() {
  try {
    const stored = await loadTextures();
    for (const texture of stored) {
      if (!store.layerStack.some((layer) => layer.id === texture.id)) {
        store.addTextureLayer(texture.id, texture.name, false);
      }
    }
  } catch (error) {
    logError(error, "Couldn't load stored texture layers");
  }
}

function hasDisplayableVariable() {
  return Object.values(modelInfo.value?.vars ?? {}).some(
    (varinfo) => !varinfo.hidden
  );
}

async function loadCurrentSource(resetStore = true) {
  const updateId = ++sourceUpdateId;
  resetForSourceChange(resetStore);
  await updateSrc(updateId);
  if (updateId !== sourceUpdateId) {
    return;
  }
  if (sourceValid.value && !hasDisplayableVariable()) {
    // Grid detection and the grid components need a selectable variable.
    logError(
      "The dataset only contains coordinates or variables without a spatial dimension.",
      "No displayable variables"
    );
    detectedGridType.value = GRID_TYPES.ERROR;
    store.stopLoading();
    return;
  }
  pickLevel();
  initLayersFromParams();
  void restoreStoredTextureLayers();
  await initControlsFromSource();
  isInitialized.value = true;
  await setGridType(true);
}

// A type prefix like `zarr3+` skips probing the other types and the JSON index.
function indexFromRemote(src: string, tokenize: (store: string) => string) {
  const { format, url } = splitSourceType(src);
  const fetchSrc = tokenize(url);
  return format === undefined
    ? [indexFromZarr(fetchSrc), indexFromIndex(fetchSrc, tokenize)]
    : [indexFromZarr(fetchSrc, format)];
}

// A NetCDF file on the user's own Jupyter server needs the XSRF token like the
// zarr stores; the tokenized URL is also the store key, so reopens carry it.
function indexFromRemoteNetCDF(src: string) {
  const { format, url } = splitSourceType(src);
  const fetchSrc = withSourceType(
    withStoreXsrfToken(url, document.cookie, location.href),
    format
  );
  return indexFromNetCDF(fetchSrc, fetchSrc);
}

async function updateSrc(updateId: number) {
  const src = props.src;
  ZarrDataManager.invalidateCache();
  sourceValid.value = false;
  store.isInitializingVariable = true;
  await waitForLocalSource(src);
  let indexPromises: Promise<TSources>[];
  if (isLocalNetCDFSource(src)) {
    const file = getLocalNetCDF(src);
    indexPromises = file
      ? [indexFromNetCDF(file, src)]
      : [
          Promise.reject(
            new Error("Please select the local NetCDF file again.")
          ),
        ];
  } else if (isRemoteNetCDFSource(src)) {
    indexPromises = [indexFromRemoteNetCDF(src)];
  } else if (isLocalZarrSource(src)) {
    // No JSON index for local directories: it would fetch zarr://local/.
    indexPromises = [indexFromZarr(src)];
  } else {
    // FIXME: Trying zarr and json-index in parallel and picking the first that
    // works. If both fail, we log the last error which is from the json-index.
    // This leads to confusing error messages if the zarr source is supposed to
    // work but fails for some reason.
    // On JupyterHub, stores on the user's own server need Jupyter's XSRF
    // token; it is added here, not to `src`, so the hash and the data-path
    // input stay clean. Stores named inside a JSON index get it the same way.
    const tokenize = (store: string) =>
      withStoreXsrfToken(store, document.cookie, location.href);
    indexPromises = indexFromRemote(src, tokenize);
  }
  const indices = await Promise.allSettled(indexPromises);
  let lastError = null;
  if (updateId !== sourceUpdateId || src !== props.src) {
    return;
  }
  for (const index of indices) {
    if (index.status === "fulfilled") {
      sourceValid.value = true;
      prepareDefaults(src, index.value);
      break;
    } else if (!(lastError instanceof MetadataJsonError)) {
      lastError = index.reason;
    }
  }
  store.setLive(paramLive.value === "true");
  if (store.live && sourceValid.value && datasources.value) {
    await seedLiveTimestep(datasources.value, updateId);
  }
  store.signifyDatasetChange();
  if (!sourceValid.value && lastError) {
    logError(lastError, "Failed to fetch data");
  }
}

/**
 * Fetch the currently-available timestep of a live dataset and use it as the
 * initial time index, so the first render requests a chunk that actually
 * exists. Best-effort: on failure the live controller will still recover by
 * retrying once it starts. Bounded by a timeout so a stuck endpoint cannot
 * block the whole dataset from loading.
 */
async function seedLiveTimestep(sources: TSources, updateId: number) {
  const baseUrl = liveStoreBaseUrl(sources);
  if (!baseUrl) {
    return;
  }
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 10000);
  try {
    const current = await fetchCurrentTimestep(baseUrl, abortController.signal);
    if (updateId !== sourceUpdateId) {
      return;
    }
    urlParameterStore.paramDimIndices["time"] = String(current);
    store.setLiveTimestep(current);
  } catch (error) {
    logError(
      error,
      `Live dataset: could not reach ${baseUrl}/current-timestep ` +
        `(check the endpoint is served next to the store and CORS-enabled)`
    );
  } finally {
    clearTimeout(timeout);
  }
}

const makeSnapshot = (options: TSnapshotOptions) => {
  if (globe.value) {
    globe.value.makeSnapshot(options);
  }
};

const toggleRotate = () => {
  if (globe.value) {
    globe.value.toggleRotate();
  }
};

const selectGridType = (gridType: T_GRID_TYPES) => {
  const detected = detectedGridType.value;
  if (!detected) {
    return;
  }
  // If selecting the detected type, clear the param override
  paramGridType.value = gridType === detected ? undefined : gridType;
};

const toggleInfoPanel = () => {
  infoPanelOpen.value = !infoPanelOpen.value;
};

const enterDistractionFree = () => {
  panelVisibleBeforeDistractionFree.value = store.controlPanelVisible;
  distractionFree.value = true;
  store.setControlPanelVisible(false);
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
};

const exitDistractionFree = (forceShowPanel = false) => {
  distractionFree.value = false;
  store.setControlPanelVisible(
    forceShowPanel ? true : panelVisibleBeforeDistractionFree.value
  );
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
};

const toggleDistractionFree = () => {
  hyperglobeModeActive.value = false;
  if (distractionFree.value) {
    exitDistractionFree();
  } else {
    enterDistractionFree();
  }
};

const applyHyperglobePreset = () => {
  if (hyperglobeModeActive.value) {
    hyperglobeModeActive.value = false;
    exitDistractionFree(true);
    return;
  }

  hyperglobeModeActive.value = true;
  store.projectionMode = PROJECTION_TYPES.AZIMUTHAL_HYBRID;
  store.projectionCenter = { lat: -90, lon: -90 };

  enterDistractionFree();
  globe.value?.applyCameraPreset(HYPERGLOBE_CAMERA_PRESET);
};

const applyHyperglobePresenter = () => {
  store.projectionMode = PROJECTION_TYPES.AZIMUTHAL_HYBRID;
  store.projectionCenter = { lat: -90, lon: -90 };
  globe.value?.applyCameraPreset(HYPERGLOBE_CAMERA_PRESET);
  // Defer long enough for useUrlSync's debounced projection center (200ms)
  // to flush into the URL hash before the popup reads it.
  setTimeout(() => openDisplayWindow(), 300);
};

onMounted(async () => {
  await loadCurrentSource(false);
});

// A changed hash (an edited or pasted link, the presenter's display) also
// changes the GeoJSON layers; the other layers follow the next dataset.
watch(
  () => paramLayers.value,
  (layers) => {
    if (isInitialized.value) {
      applyGeoJsonLayersParam(parseLayersParam(layers));
    }
  }
);

// GeoJSON files dropped anywhere on the window become layers.
useEventListener(window, "dragover", (event: DragEvent) => {
  if (event.dataTransfer?.types.includes("Files")) {
    event.preventDefault();
  }
});

useEventListener(window, "drop", (event: DragEvent) => {
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) {
    return;
  }
  event.preventDefault();
  for (const file of files) {
    if (isSupportedGeoJsonLayerFile(file)) {
      void addGeoJsonLayerFromFile(file);
    } else {
      logError(
        "Only GeoJSON files (.geojson, .json) can be dropped as layers.",
        `Couldn't add "${file.name}" as a layer`
      );
    }
  }
});

// Prevent the long-press context menu on touch-enabled devices (e.g. touchscreen
// laptops) while still allowing right-click context menus from a regular mouse.
let lastPointerType = "mouse";
useEventListener(window, "pointerdown", (e: PointerEvent) => {
  lastPointerType = e.pointerType;
});
useEventListener(
  window,
  "contextmenu",
  (e: MouseEvent) => {
    if (lastPointerType === "touch") {
      e.preventDefault();
    }
  },
  { capture: true }
);

useEventListener(window, "keydown", (e: KeyboardEvent) => {
  if (isDisplayMode.value) {
    // Disable shortcuts in display/presenter mode to avoid interfering with presenter controls
    return;
  }
  const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") {
    return;
  }
  const key = e.key.toLowerCase();
  if (key === " " && tag === "button") {
    return;
  }
  if (key === "r") {
    toggleRotate();
  } else if (key === "n") {
    store.requestNorthReset();
  } else if (key === "d") {
    toggleDistractionFree();
  } else if (key === "g") {
    applyHyperglobePreset();
  } else if (key === "h" && !isMobileDevice()) {
    applyHyperglobePresenter();
  } else if (key === " ") {
    e.preventDefault();
    toggleTimeAnimation();
  }
});
</script>

<template>
  <main>
    <Toast />
    <div v-show="!distractionFree && !isDisplayMode">
      <GlobeControls
        ref="controls"
        :model-info="modelInfo"
        :grid-type="activeGridType"
        :current-source="props.src"
        :info-panel-open="infoPanelOpen"
        @on-snapshot="makeSnapshot"
        @on-rotate="toggleRotate"
        @toggle-display="toggleDisplayWindow"
        @toggle-info-panel="toggleInfoPanel"
      />
    </div>

    <div v-if="isAnimationPlaying" class="top-right-loader">
      <button
        type="button"
        class="button is-ghost has-text-white is-fullwidth p-0 is-size-2"
        title="Animation playing — click to stop"
        aria-label="Stop animation"
        @click="stopAnimation"
      >
        <span class="icon">
          <i class="fa-solid fa-play fa-beat-fade" aria-hidden="true"></i>
        </span>
      </button>
    </div>
    <div v-else-if="loading" class="top-right-loader loader" />
    <section
      v-if="detectedGridType === GRID_TYPES.ERROR"
      class="hero is-fullheight w-100"
      style="background: linear-gradient(135deg, #f8fafc 60%, #ffe5e5 100%)"
    >
      <div class="hero-body">
        <div class="container has-text-centered">
          <p class="title pb-4">Error</p>
          <p class="subtitle" style="color: #333">
            Sorry, we couldn't load your data. Please check the source and try
            again.
          </p>
        </div>
      </div>
    </section>
    <div v-else ref="canvasWrapper" class="grid-canvas-wrapper">
      <currentGlobeComponent
        v-if="detectedGridType !== undefined"
        ref="globe"
        :key="globeKey"
        :datasources="datasources"
        :is-rotated="detectedGridType === GRID_TYPES.REGULAR_ROTATED"
      />
      <HoverReadout v-if="detectedGridType !== undefined" />
      <GeoJsonHoverReadout v-if="detectedGridType !== undefined" />
      <GeoJsonLegend v-if="detectedGridType !== undefined" />
      <DistanceScale v-if="detectedGridType !== undefined" />
      <BasemapAttribution v-if="detectedGridType !== undefined" />
    </div>
    <div
      v-if="!isDisplayMode"
      v-show="!distractionFree"
      class="buttons about-corner-link"
    >
      <InfoPanel
        :datasources="datasources"
        :grid-type="detectedGridType"
        :is-open="infoPanelOpen"
        @close="infoPanelOpen = false"
        @select-grid-type="selectGridType"
      />
      <AboutView />
    </div>
  </main>
</template>

<style lang="scss">
@use "bulma/sass/utilities" as bulmaUt;

main {
  overflow: hidden;
  display: flex;
  @media only screen and (max-width: bulmaUt.$tablet) {
    flex-direction: column;
  }
}

div.top-right-loader {
  position: absolute;
  top: 10px;
  right: 10px;
  height: 40px;
  width: 40px;
  z-index: 1000;
}

.about-corner-link {
  position: absolute;
  bottom: 18px;
  right: 18px;
}

.grid-canvas-wrapper {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
</style>
