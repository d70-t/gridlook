<script lang="ts" setup>
import { storeToRefs } from "pinia";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import {
  SelectListbox,
  type SelectModelValue,
  SelectOption,
  SelectPopover,
  SelectRoot,
  SelectTrailingIcon,
  SelectTrigger,
  SelectValue,
} from "vue3-select-component";
import "vue3-select-component/styles.css";

import { GRID_TYPES, type T_GRID_TYPES } from "@/lib/data/gridTypeDetector.ts";
import {
  getRgbDimensionOptions,
  getRgbVariableOptions,
  RGB_MAX_DIMENSION_LENGTH,
} from "@/lib/data/rgbComposite.ts";
import {
  getVariableGroup,
  levelAxesAreIdentical,
} from "@/lib/data/vectorField.ts";
import { LAND_SEA_MASK_MODES } from "@/lib/layers/equirectLayer.ts";
import {
  parseChoroplethBound,
  scanFeatureProperty,
  type TChoroplethRange,
} from "@/lib/layers/geojsonChoropleth.ts";
import { geojsonGeometryKinds } from "@/lib/layers/geojsonGeometry.ts";
import { getGeoJsonLayerData } from "@/lib/layers/geojsonLayerData.ts";
import {
  GEOJSON_LAYER_UPLOAD_ACCEPT,
  isSupportedGeoJsonLayerFile,
} from "@/lib/layers/geojsonLayerFormats.ts";
import {
  isSupportedTextureLayerFile,
  TEXTURE_LAYER_UPLOAD_ACCEPT,
} from "@/lib/layers/textureLayerFormats.ts";
import {
  deleteTexture,
  getTexture,
  saveTexture,
} from "@/lib/layers/textureStore.ts";
import {
  availableColormaps,
  type TColorMap,
} from "@/lib/shaders/colormapShaders.ts";
import type { TModelInfo } from "@/lib/types/GlobeTypes.ts";
import { getVolumeUnavailableReason } from "@/lib/volume/volumeVariables.ts";
import {
  BUILTIN_LAYER_NAMES,
  COASTLINE_RESOLUTIONS,
  GEOJSON_LAYER_STYLE_DEFAULTS,
  GEOJSON_POINT_SIZE,
  GRATICULE_SPACINGS,
  LAYER_KINDS,
  LAYER_OPACITY,
  POINT_DENSITY_SCALING,
  POINT_SIZE_SCALE,
  useGlobeControlStore,
  type TGeoJsonLayerStyle,
  type TLayerEntry,
  type TLayerKind,
} from "@/store/store.ts";
import { useGeoJsonLayers } from "@/ui/common/useGeoJsonLayers.ts";
import { useLog } from "@/ui/common/useLog.ts";
import RgbControls from "@/ui/overlays/controls/RgbControls.vue";
import VolumeControls from "@/ui/overlays/controls/VolumeControls.vue";
import { BasemapTileType, fetchBasemapCatalog } from "@/utils/basemap.ts";
import { formatValue } from "@/utils/formatValue.ts";

const props = defineProps<{
  modelInfo?: TModelInfo;
  gridType?: T_GRID_TYPES;
}>();

const store = useGlobeControlStore();
const {
  coastlineColor,
  coastlineResolution,
  dimSlidersValues,
  graticuleSpacing,
  selectedBasemap,
  layerStack,
  showCoastLines,
  showGraticules,
  streamlinePair,
  streamlineLoading,
  streamlineProgress,
  streamlineLoadingStage,
  streamlineLevelIndex,
  streamlineLevelInfo,
  streamlineSelection,
  volumeLoading,
  volumeProgress,
  volumeAvailable,
  rgbAvailable,
  rgbLoading,
  varnameDisplay,
  varnameSelector,
  varinfo,
} = storeToRefs(store);
const { logError } = useLog();
const { addGeoJsonLayerFromFile, addGeoJsonLayerFromUrl, retryGeoJsonLayer } =
  useGeoJsonLayers();

const LAYER_UPLOAD_ACCEPT = `${TEXTURE_LAYER_UPLOAD_ACCEPT},${GEOJSON_LAYER_UPLOAD_ACCEPT}`;
const COLORMAP_NAMES = Object.keys(availableColormaps) as TColorMap[];

const streamlineLoadingLabel = computed(() =>
  streamlineProgress.value === undefined
    ? streamlineLoadingStage.value
    : `${streamlineLoadingStage.value}: ${streamlineProgress.value}%`
);

const fileInput = ref<HTMLInputElement>();
const geoJsonUrl = ref("");
// a GeoJSON layer still waiting for its URL, shown on top of the stack where
// the layer will appear
const geoJsonUrlFormOpen = ref(false);
const geoJsonUrlInput = ref<HTMLInputElement>();
const draggedId = ref<string | undefined>(undefined);
const dropTargetIndex = ref<number | undefined>(undefined);
const expandedLayerId = ref<string | undefined>(undefined);

const isVectorBasemap = computed(
  () =>
    store.basemaps?.find((entry) => entry.id === store.selectedBasemap)
      ?.type === BasemapTileType.VECTOR
);
const addLayerSelection = ref<TAddLayerAction | null>(null);
const LAYER_ENTRY_SELECTOR = ".layer-entry";

const ADD_LAYER_ACTIONS = {
  COASTLINES: LAYER_KINDS.COASTLINES,
  GRATICULES: LAYER_KINDS.GRATICULES,
  STREAMLINES: LAYER_KINDS.STREAMLINES,
  VOLUME: LAYER_KINDS.VOLUME,
  RGB: LAYER_KINDS.RGB,
  BASEMAP: LAYER_KINDS.BASEMAP,
  UPLOAD: "upload",
  GEOJSON_URL: "geojson-url",
  VARIABLE_IMAGE: "variable-image",
} as const;

type TAddLayerAction =
  (typeof ADD_LAYER_ACTIONS)[keyof typeof ADD_LAYER_ACTIONS];

type TAddLayerOption = {
  value: TAddLayerAction;
  label: string;
  icon: string;
  disabled?: boolean;
  disabledReason?: string;
};

const vectorVariableGroup = computed(() => {
  const activePair = store.isStreamlineLayerEnabled()
    ? streamlinePair.value
    : undefined;
  return getVariableGroup(activePair?.u ?? varnameSelector.value);
});

const vectorVariables = computed(() =>
  Object.keys(props.modelInfo?.vars ?? {})
    .filter(
      (name) =>
        !props.modelInfo?.vars[name].hidden &&
        getVariableGroup(name) === vectorVariableGroup.value
    )
    .sort((a, b) => a.localeCompare(b))
);

const volumeUnavailableReason = computed(() =>
  getVolumeUnavailableReason(
    props.modelInfo,
    varnameSelector.value,
    props.gridType,
    volumeAvailable.value
  )
);

const rgbUnavailableReason = computed(() => {
  if (!rgbAvailable.value) {
    return "RGB composites are drawn on HEALPix and regular grids only";
  }
  const options = getRgbDimensionOptions(
    varinfo.value?.dimRanges,
    varinfo.value?.dimInfo
  );
  // three arrays next to it can be the channels instead
  const variables = getRgbVariableOptions(
    props.modelInfo?.vars,
    varnameSelector.value
  );
  return options.length === 0 && variables.length < 3
    ? `This variable has no band-like dimension (3 to ${RGB_MAX_DIMENSION_LENGTH} entries, not time) and no three variables like it`
    : undefined;
});

function vectorVariableLabel(name: string) {
  return name.slice(name.lastIndexOf("/") + 1);
}

function vectorComponentValue(component: "u" | "v") {
  const value = streamlineSelection.value.automatic
    ? (streamlinePair.value?.[component] ?? "")
    : (streamlineSelection.value[component] ?? "");
  return vectorVariables.value.includes(value) ? value : "";
}

function setVectorComponent(component: "u" | "v", value: string) {
  store.setStreamlineSelection({
    automatic: false,
    u: vectorComponentValue("u") || undefined,
    v: vectorComponentValue("v") || undefined,
    [component]: value || undefined,
  });
}

const LAYER_BUTTONS = {
  DOWNLOAD: "download",
  OPACITY: "opacity",
  REMOVE: "remove",
} as const;

type TLayerButton = (typeof LAYER_BUTTONS)[keyof typeof LAYER_BUTTONS];

type TLayerProperties = {
  buttons: TLayerButton[];
};

function setStreamlineLevel(value: string) {
  const values = streamlineLevelInfo.value?.values;
  if (!values) {
    return;
  }
  const index = coordinateIndex(values, value);
  if (index === -1) {
    return;
  }
  const dimensionIndex = coupledScalarLevelDimensionIndex.value;
  if (dimensionIndex === -1) {
    store.setStreamlineLevelIndex(index);
    return;
  }
  store.setStreamlineLevelIndex(index, false);
  if (dimSlidersValues.value[dimensionIndex] !== index) {
    dimSlidersValues.value[dimensionIndex] = index;
  }
}

function selectedStreamlineLevelValue() {
  const value = streamlineLevelInfo.value?.values[streamlineLevelIndex.value];
  return value === undefined ? "" : String(value);
}

const coupledScalarLevelDimensionIndex = computed(() => {
  if (!store.isStreamlineLayerEnabled()) {
    return -1;
  }
  const dimensionName = streamlineLevelInfo.value?.dimensionName;
  const exactIndex = varinfo.value?.dimRanges.findIndex(
    (range) => range?.name === dimensionName
  );
  if (exactIndex === undefined || exactIndex === -1) {
    return -1;
  }
  const scalarInfo = varinfo.value?.dimInfo[exactIndex];
  const streamlineInfo = streamlineLevelInfo.value;
  if (!scalarInfo || !("values" in scalarInfo) || !streamlineInfo) {
    return -1;
  }
  return levelAxesAreIdentical(
    {
      dimensionName: varinfo.value!.dimRanges[exactIndex]!.name,
      values: Array.from(scalarInfo.values),
      units: scalarInfo.units,
    },
    streamlineInfo
  )
    ? exactIndex
    : -1;
});

function coordinateIndex(values: ArrayLike<unknown>, value: unknown) {
  const normalized = String(value);
  return Array.from(values).findIndex(
    (candidate) => String(candidate) === normalized
  );
}

function syncStreamlineLevelFromScalar() {
  const dimensionIndex = coupledScalarLevelDimensionIndex.value;
  if (dimensionIndex === -1) {
    return;
  }
  const scalarIndex = dimSlidersValues.value[dimensionIndex];
  if (scalarIndex === null) {
    return;
  }
  store.setStreamlineLevelIndex(scalarIndex, false);
}

function syncScalarLevelFromStreamline() {
  const dimensionIndex = coupledScalarLevelDimensionIndex.value;
  if (
    dimensionIndex !== -1 &&
    dimSlidersValues.value[dimensionIndex] !== streamlineLevelIndex.value
  ) {
    dimSlidersValues.value[dimensionIndex] = streamlineLevelIndex.value;
  }
}

let pendingScalarVariable: string | undefined;

watch(
  () => varnameSelector.value,
  (varname) => {
    pendingScalarVariable = varname;
  }
);

watch(
  () => [...dimSlidersValues.value],
  () => {
    if (!pendingScalarVariable && !store.isInitializingVariable) {
      syncStreamlineLevelFromScalar();
    }
  }
);

watch(
  () => streamlineLevelInfo.value,
  (levelInfo, previousLevelInfo) => {
    if (
      levelInfo &&
      levelInfo !== previousLevelInfo &&
      !pendingScalarVariable
    ) {
      syncStreamlineLevelFromScalar();
    }
  }
);

watch(
  () => varinfo.value,
  async () => {
    const varname = pendingScalarVariable;
    if (!varname || varname !== varnameSelector.value) {
      return;
    }
    // Let the new grid consume its initialization write before requesting a
    // second slice aligned to the preserved streamline level.
    await nextTick();
    if (
      pendingScalarVariable !== varname ||
      varname !== varnameSelector.value
    ) {
      return;
    }
    pendingScalarVariable = undefined;
    syncScalarLevelFromStreamline();
  }
);

function streamlineLevelLabel() {
  return (
    streamlineLevelInfo.value?.longName ??
    streamlineLevelInfo.value?.dimensionName ??
    "Level"
  );
}

function formatStreamlineLevel(value: number | bigint | string) {
  const units = streamlineLevelInfo.value?.units?.trim();
  return units ? `${String(value)} ${units}` : String(value);
}

const LAYER_ICONS: Record<TLayerKind, string> = {
  [LAYER_KINDS.COASTLINES]: "fa-earth-europe",
  [LAYER_KINDS.GRATICULES]: "fa-globe",
  [LAYER_KINDS.GRID]: "fa-border-all",
  [LAYER_KINDS.STREAMLINES]: "fa-wind",
  [LAYER_KINDS.VOLUME]: "fa-cloud",
  [LAYER_KINDS.RGB]: "fa-palette",
  [LAYER_KINDS.TEXTURE]: "fa-image",
  [LAYER_KINDS.GEOJSON]: "fa-draw-polygon",
  [LAYER_KINDS.BASEMAP]: "fa-mask",
};

const LAYER_PROPERTIES: Record<TLayerKind, TLayerProperties> = {
  [LAYER_KINDS.COASTLINES]: {
    buttons: [LAYER_BUTTONS.REMOVE],
  },
  [LAYER_KINDS.GRATICULES]: {
    buttons: [LAYER_BUTTONS.REMOVE],
  },
  [LAYER_KINDS.GRID]: {
    buttons: [LAYER_BUTTONS.OPACITY],
  },
  [LAYER_KINDS.STREAMLINES]: {
    buttons: [LAYER_BUTTONS.OPACITY, LAYER_BUTTONS.REMOVE],
  },
  [LAYER_KINDS.VOLUME]: {
    buttons: [LAYER_BUTTONS.OPACITY, LAYER_BUTTONS.REMOVE],
  },
  [LAYER_KINDS.RGB]: {
    buttons: [LAYER_BUTTONS.OPACITY, LAYER_BUTTONS.REMOVE],
  },
  [LAYER_KINDS.TEXTURE]: {
    buttons: [
      LAYER_BUTTONS.OPACITY,
      LAYER_BUTTONS.DOWNLOAD,
      LAYER_BUTTONS.REMOVE,
    ],
  },
  [LAYER_KINDS.BASEMAP]: {
    buttons: [LAYER_BUTTONS.OPACITY, LAYER_BUTTONS.REMOVE],
  },
  [LAYER_KINDS.GEOJSON]: {
    buttons: [LAYER_BUTTONS.OPACITY, LAYER_BUTTONS.REMOVE],
  },
};

onMounted(async () => {
  try {
    if (store.basemapCatalogUrl === undefined) {
      throw new Error("No basemap url found.");
    }
    const catalog = await fetchBasemapCatalog(store.basemapCatalogUrl);

    if (typeof catalog !== "object") {
      throw new Error(
        "failed to parse the catalog. Make sure it is available and valid JSON."
      );
    } else if (catalog === null) {
      throw new Error("Failed to fetch the catalog.");
    } else if (catalog.basemaps.length === 0) {
      throw new Error("The fetched catalog does not contain any entries.");
    }
    store.updateBasemaps(catalog.basemaps);
  } catch (error) {
    logError(error, "Couldn't load the list of basemaps");
  }
});

async function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file && isSupportedGeoJsonLayerFile(file)) {
    await addGeoJsonLayerFromFile(file);
    return;
  }
  if (!file || !isSupportedTextureLayerFile(file)) {
    return;
  }
  try {
    const stored = await saveTexture(file.name, file);
    store.addTextureLayer(stored.id, stored.name);
  } catch (error) {
    logError(error, "Couldn't store the uploaded texture");
  }
}

function loadGeoJsonUrl() {
  const url = geoJsonUrl.value.trim();
  if (!url) {
    return;
  }
  if (!addGeoJsonLayerFromUrl(url)) {
    logError("This URL already is a layer.", "GeoJSON layer");
    return;
  }
  closeGeoJsonUrlForm();
}

function closeGeoJsonUrlForm() {
  geoJsonUrl.value = "";
  geoJsonUrlFormOpen.value = false;
}

function getGeoJsonStyle(layer: TLayerEntry): TGeoJsonLayerStyle {
  return layer.geojsonStyle ?? GEOJSON_LAYER_STYLE_DEFAULTS;
}

// What each loaded GeoJSON layer has to draw, so the panel offers only the
// controls that apply. Rescanned only when a layer's data arrives.
const geoJsonGeometryKindsById = computed(() => {
  const kinds = new Map<string, ReturnType<typeof geojsonGeometryKinds>>();
  for (const layer of store.layerStack) {
    // geojsonNumericProperties is set once the data is there
    const data = layer.geojsonNumericProperties
      ? getGeoJsonLayerData(layer.id)
      : undefined;
    if (data) {
      kinds.set(layer.id, geojsonGeometryKinds(data));
    }
  }
  return kinds;
});

// While the data is not there yet, every control is offered.
function hasGeoJsonGeometry(
  layer: TLayerEntry,
  kind: keyof ReturnType<typeof geojsonGeometryKinds>
) {
  return geoJsonGeometryKindsById.value.get(layer.id)?.[kind] ?? true;
}

function setGeoJsonStyle(
  layer: TLayerEntry,
  key: keyof Pick<TGeoJsonLayerStyle, "fillColor" | "strokeColor" | "colormap">,
  event: Event
) {
  store.updateGeoJsonLayerStyle(layer.id, {
    [key]: (event.target as HTMLInputElement | HTMLSelectElement).value,
  });
}

function setGeoJsonColorBy(layer: TLayerEntry, event: Event) {
  // manual range bounds belong to the previous property
  store.updateGeoJsonLayerStyle(layer.id, {
    colorBy: (event.target as HTMLSelectElement).value || undefined,
    rangeLow: undefined,
    rangeHigh: undefined,
  });
}

function setGeoJsonRangeBound(
  layer: TLayerEntry,
  key: keyof Pick<TGeoJsonLayerStyle, "rangeLow" | "rangeHigh">,
  event: Event
) {
  store.updateGeoJsonLayerStyle(layer.id, {
    [key]: parseChoroplethBound((event.target as HTMLInputElement).value),
  });
}

// the data range a bound left empty falls back to
function geoJsonRangePlaceholder(
  layer: TLayerEntry,
  side: keyof TChoroplethRange
) {
  const property = getGeoJsonStyle(layer).colorBy;
  const data = getGeoJsonLayerData(layer.id);
  const autoRange =
    property && data
      ? scanFeatureProperty(data, property).autoRange
      : undefined;
  return autoRange ? formatValue(autoRange[side]) : "auto";
}

async function removeLayer(layer: TLayerEntry) {
  expandedLayerId.value = undefined;
  // texture and GeoJSON layers keep their visibility on the entry itself
  if (
    layer.kind !== LAYER_KINDS.TEXTURE &&
    layer.kind !== LAYER_KINDS.GEOJSON &&
    isLayerVisible(layer)
  ) {
    toggleLayer(layer);
  }
  store.removeLayer(layer.id);
  if (layer.kind !== LAYER_KINDS.TEXTURE) {
    return;
  }
  try {
    await deleteTexture(layer.id);
  } catch (error) {
    logError(error, "Couldn't delete the stored texture");
  }
}

async function downloadLayer(layer: TLayerEntry) {
  try {
    const texture = await getTexture(layer.id);
    if (!texture) {
      return;
    }
    const url = URL.createObjectURL(texture.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = texture.name.replace(/\s/g, "");
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    logError(error, "Couldn't download the stored texture");
  }
}

function onDragStart(event: DragEvent, layer: TLayerEntry) {
  if (isLayerControl(event.target) || isLayerControl(document.activeElement)) {
    event.preventDefault();
    endDrag();
    return;
  }
  draggedId.value = layer.id;
  event.dataTransfer!.effectAllowed = "move";
}

function onDragOver(event: DragEvent, index: number) {
  event.preventDefault();
  dropTargetIndex.value = index;
}

function onDrop(index: number) {
  if (draggedId.value) {
    store.moveLayer(draggedId.value, index);
  }
  endDrag();
}

function isLayerControl(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        ".layer-actions, .layer-details, .streamline-components, .volume-controls, .rgb-layer-controls"
      )
    )
  );
}

function getLayerIndexAtPoint(clientX: number, clientY: number) {
  const target = document.elementFromPoint(clientX, clientY);
  const entry = target?.closest(LAYER_ENTRY_SELECTOR);
  if (!(entry instanceof HTMLElement)) {
    return undefined;
  }
  const index = Number(entry.dataset.layerIndex);
  return Number.isNaN(index) ? undefined : index;
}

function onTouchStart(event: TouchEvent, layer: TLayerEntry, index: number) {
  if (event.touches.length !== 1 || isLayerControl(event.target)) {
    return;
  }
  event.preventDefault();
  draggedId.value = layer.id;
  dropTargetIndex.value = index;
}

function onTouchMove(event: TouchEvent) {
  if (!draggedId.value) {
    return;
  }
  const touch = event.touches[0];
  if (!touch) {
    return;
  }
  event.preventDefault();
  const index = getLayerIndexAtPoint(touch.clientX, touch.clientY);
  if (index !== undefined) {
    dropTargetIndex.value = index;
  }
}

function onTouchEnd() {
  if (draggedId.value && dropTargetIndex.value !== undefined) {
    store.moveLayer(draggedId.value, dropTargetIndex.value);
  }
  endDrag();
}

function endDrag() {
  draggedId.value = undefined;
  dropTargetIndex.value = undefined;
}

function isLayerVisible(layer: TLayerEntry) {
  if (layer.kind === LAYER_KINDS.COASTLINES) {
    return showCoastLines.value;
  }
  if (layer.kind === LAYER_KINDS.GRATICULES) {
    return showGraticules.value;
  }
  return layer.visible;
}

function isLayerAvailable(layer: TLayerEntry) {
  if (layer.kind === LAYER_KINDS.VOLUME) {
    return !volumeUnavailableReason.value;
  }
  if (layer.kind === LAYER_KINDS.RGB) {
    return rgbAvailable.value;
  }
  return layer.kind !== LAYER_KINDS.STREAMLINES || Boolean(props.modelInfo);
}

const displayedLayerStack = computed(() =>
  layerStack.value.filter(isLayerAvailable)
);

function hasDisplayedLayer(kind: TLayerKind) {
  return displayedLayerStack.value.some((layer) => layer.kind === kind);
}

// eslint-disable-next-line max-lines-per-function
const addLayerOptions = computed<TAddLayerOption[]>(() => {
  const options: TAddLayerOption[] = [];
  if (!hasDisplayedLayer(LAYER_KINDS.COASTLINES)) {
    options.push({
      value: ADD_LAYER_ACTIONS.COASTLINES,
      label: BUILTIN_LAYER_NAMES[LAYER_KINDS.COASTLINES],
      icon: LAYER_ICONS[LAYER_KINDS.COASTLINES],
    });
  }
  if (!hasDisplayedLayer(LAYER_KINDS.GRATICULES)) {
    options.push({
      value: ADD_LAYER_ACTIONS.GRATICULES,
      label: BUILTIN_LAYER_NAMES[LAYER_KINDS.GRATICULES],
      icon: LAYER_ICONS[LAYER_KINDS.GRATICULES],
    });
  }
  if (!hasDisplayedLayer(LAYER_KINDS.STREAMLINES)) {
    options.push({
      value: ADD_LAYER_ACTIONS.STREAMLINES,
      label: BUILTIN_LAYER_NAMES[LAYER_KINDS.STREAMLINES],
      icon: LAYER_ICONS[LAYER_KINDS.STREAMLINES],
      disabled: !props.modelInfo,
    });
  }
  if (!hasDisplayedLayer(LAYER_KINDS.VOLUME)) {
    options.push({
      value: ADD_LAYER_ACTIONS.VOLUME,
      label: BUILTIN_LAYER_NAMES[LAYER_KINDS.VOLUME],
      icon: LAYER_ICONS[LAYER_KINDS.VOLUME],
      disabled: Boolean(volumeUnavailableReason.value),
      disabledReason: volumeUnavailableReason.value,
    });
  }
  if (!hasDisplayedLayer(LAYER_KINDS.RGB)) {
    options.push({
      value: ADD_LAYER_ACTIONS.RGB,
      label: BUILTIN_LAYER_NAMES[LAYER_KINDS.RGB],
      icon: LAYER_ICONS[LAYER_KINDS.RGB],
      disabled: Boolean(rgbUnavailableReason.value),
      disabledReason: rgbUnavailableReason.value,
    });
  }
  if (!hasDisplayedLayer(LAYER_KINDS.BASEMAP)) {
    options.push({
      value: ADD_LAYER_ACTIONS.BASEMAP,
      label: BUILTIN_LAYER_NAMES[LAYER_KINDS.BASEMAP],
      icon: LAYER_ICONS[LAYER_KINDS.BASEMAP],
    });
  }
  options.push(
    {
      value: ADD_LAYER_ACTIONS.UPLOAD,
      label: "Upload image or GeoJSON layer",
      icon: "fa-upload",
    },
    {
      value: ADD_LAYER_ACTIONS.GEOJSON_URL,
      label: "GeoJSON layer from URL",
      icon: "fa-link",
    },
    {
      value: ADD_LAYER_ACTIONS.VARIABLE_IMAGE,
      label:
        varnameDisplay.value === "-"
          ? "Current variable as image layer"
          : `"${varnameDisplay.value}" as image layer`,
      icon: "fa-camera",
      disabled: store.gridExportLoading || varnameDisplay.value === "-",
    }
  );
  return options;
});

function addLayer(action: TAddLayerAction) {
  if (action === ADD_LAYER_ACTIONS.COASTLINES) {
    store.restoreBuiltinLayer(LAYER_KINDS.COASTLINES);
    if (!showCoastLines.value) {
      store.toggleCoastLines();
    }
  } else if (action === ADD_LAYER_ACTIONS.GRATICULES) {
    store.restoreBuiltinLayer(LAYER_KINDS.GRATICULES);
    if (!showGraticules.value) {
      store.toggleGraticules();
    }
  } else if (action === ADD_LAYER_ACTIONS.STREAMLINES) {
    store.restoreBuiltinLayer(LAYER_KINDS.STREAMLINES);
    store.setStreamlineLayerEnabled(true);
  } else if (action === ADD_LAYER_ACTIONS.VOLUME) {
    store.restoreBuiltinLayer(LAYER_KINDS.VOLUME);
    store.setVolumeLayerEnabled(true);
  } else if (action === ADD_LAYER_ACTIONS.RGB) {
    store.setRgbLayerEnabled(true);
  } else if (action === ADD_LAYER_ACTIONS.BASEMAP) {
    store.restoreBuiltinLayer(LAYER_KINDS.BASEMAP);
    store.setBasemapLayerEnabled(true);
  } else if (action === ADD_LAYER_ACTIONS.UPLOAD) {
    fileInput.value?.click();
  } else if (action === ADD_LAYER_ACTIONS.GEOJSON_URL) {
    geoJsonUrlFormOpen.value = true;
    void nextTick(() => geoJsonUrlInput.value?.focus());
  } else if (
    action === ADD_LAYER_ACTIONS.VARIABLE_IMAGE &&
    !store.gridExportLoading &&
    varnameDisplay.value !== "-"
  ) {
    store.requestGridExport();
  }
}

function onAddLayerSelection(value: SelectModelValue<TAddLayerAction>) {
  if (value === null || Array.isArray(value)) {
    return;
  }
  addLayerSelection.value = value;
  addLayer(value);
  void nextTick(() => {
    addLayerSelection.value = null;
  });
}

function getLayerStackIndex(layer: TLayerEntry) {
  return layerStack.value.indexOf(layer);
}

function toggleExpandedLayer(layer: TLayerEntry) {
  expandedLayerId.value =
    expandedLayerId.value === layer.id ? undefined : layer.id;
}

function toggleLayer(layer: TLayerEntry) {
  if (layer.kind === LAYER_KINDS.COASTLINES) {
    store.toggleCoastLines();
  } else if (layer.kind === LAYER_KINDS.GRATICULES) {
    store.toggleGraticules();
  } else if (layer.kind === LAYER_KINDS.TEXTURE) {
    store.updateTextureLayer(layer.id, { visible: !layer.visible });
  } else {
    store.toggleLayerVisibility(layer.id);
  }
}

function getLayerOpacity(layer: TLayerEntry) {
  return layer.opacity ?? LAYER_OPACITY.MAX;
}

function formatLayerOpacity(layer: TLayerEntry) {
  return `${(getLayerOpacity(layer) * 100).toFixed(0)}%`;
}

// Only irregular grids draw their data as points.
function hasPointControls(layer: TLayerEntry) {
  return (
    layer.kind === LAYER_KINDS.GRID && props.gridType === GRID_TYPES.IRREGULAR
  );
}

function setLayerOpacity(layer: TLayerEntry, event: Event) {
  store.updateLayerOpacity(
    layer.id,
    (event.target as HTMLInputElement).valueAsNumber
  );
}

function getLayerName(layer: TLayerEntry) {
  if (layer.kind === LAYER_KINDS.GRID && varnameDisplay.value !== "-") {
    return `${layer.name}: ${varnameDisplay.value}`;
  }
  if (layer.kind === LAYER_KINDS.STREAMLINES) {
    return "Streamlines integrated with Euler's method";
  }
  return layer.name;
}
</script>

<template>
  <div class="column">
    <ul class="layer-stack mb-2">
      <li v-if="geoJsonUrlFormOpen" class="layer-entry">
        <span class="icon is-small">
          <i class="fa-solid" :class="LAYER_ICONS[LAYER_KINDS.GEOJSON]"></i>
        </span>
        <span class="layer-name is-size-7">GeoJSON layer from URL</span>
        <div class="layer-actions">
          <button
            class="button is-small is-light"
            type="button"
            title="Cancel"
            aria-label="Cancel loading a GeoJSON layer"
            @click="closeGeoJsonUrlForm"
          >
            <span class="icon is-small"><i class="fa-solid fa-xmark"></i></span>
          </button>
        </div>
        <form
          class="geojson-url-form field has-addons mb-0"
          @submit.prevent="loadGeoJsonUrl"
        >
          <div class="control is-expanded">
            <input
              ref="geoJsonUrlInput"
              v-model="geoJsonUrl"
              class="input is-small"
              type="url"
              placeholder="https://…/regions.geojson"
              aria-label="GeoJSON layer URL"
            />
          </div>
          <div class="control">
            <button
              class="button is-small is-info"
              type="submit"
              :disabled="!geoJsonUrl.trim()"
            >
              Load
            </button>
          </div>
        </form>
      </li>
      <li
        v-for="layer in displayedLayerStack"
        :key="layer.id"
        class="layer-entry"
        :class="{
          'is-inactive': !isLayerVisible(layer),
          'is-drop-target': dropTargetIndex === getLayerStackIndex(layer),
          'is-dragging': draggedId === layer.id,
        }"
        :data-layer-index="getLayerStackIndex(layer)"
        :aria-busy="
          (layer.kind === LAYER_KINDS.STREAMLINES && streamlineLoading) ||
          (layer.kind === LAYER_KINDS.RGB && rgbLoading) ||
          (layer.kind === LAYER_KINDS.GEOJSON &&
            !layer.geojsonNumericProperties &&
            !layer.geojsonError)
        "
        @dragstart="onDragStart($event, layer)"
        @dragover="onDragOver($event, getLayerStackIndex(layer))"
        @drop="onDrop(getLayerStackIndex(layer))"
        @dragend="endDrag"
        @touchstart="onTouchStart($event, layer, getLayerStackIndex(layer))"
        @touchmove="onTouchMove"
        @touchend="onTouchEnd"
        @touchcancel="endDrag"
      >
        <div class="layer-drag-handle" draggable="true">
          <span class="icon is-small">
            <i class="fa-solid" :class="LAYER_ICONS[layer.kind]"></i>
          </span>
          <span class="layer-name is-size-7" :title="getLayerName(layer)">
            {{ layer.name }}
            <span
              v-if="layer.kind === LAYER_KINDS.VOLUME && volumeLoading"
              class="layer-progress ml-1"
              title="Preparing volume"
            >
              <span class="icon is-small" aria-hidden="true">
                <span class="loader"></span>
              </span>
              <span>{{ volumeProgress ?? 0 }}%</span>
            </span>
            <span
              v-if="layer.kind === LAYER_KINDS.RGB && rgbLoading"
              class="layer-progress ml-1"
              title="Loading RGB channels"
            >
              <span class="icon is-small" aria-hidden="true">
                <span class="loader"></span>
              </span>
            </span>
            <span
              v-if="layer.geojsonError"
              class="icon is-small has-text-danger ml-1"
              role="img"
              :title="`Failed: ${layer.geojsonError.message}`"
              :aria-label="`Failed: ${layer.geojsonError.message}`"
            >
              <i
                class="fa-solid fa-triangle-exclamation"
                aria-hidden="true"
              ></i>
            </span>
            <span
              v-else-if="
                layer.kind === LAYER_KINDS.GEOJSON &&
                !layer.geojsonNumericProperties
              "
              class="layer-progress ml-1"
              title="Loading GeoJSON"
            >
              <span class="icon is-small" aria-hidden="true">
                <span class="loader"></span>
              </span>
            </span>
            <template
              v-if="layer.kind === LAYER_KINDS.GRID && varnameDisplay !== '-'"
            >
              : <strong class="is-family-code">{{ varnameDisplay }}</strong>
            </template>
            <span
              v-if="layer.kind === LAYER_KINDS.STREAMLINES && streamlineLoading"
              class="layer-progress ml-1"
              role="img"
              tabindex="0"
              title=""
              :aria-label="streamlineLoadingLabel"
            >
              <span class="icon is-small" aria-hidden="true">
                <span class="loader"></span>
              </span>
              <span aria-hidden="true">{{ streamlineProgress ?? 0 }}%</span>
              <span
                class="streamline-progress-tooltip box px-2 py-1"
                aria-hidden="true"
              >
                {{ streamlineLoadingStage }}
              </span>
            </span>
          </span>
        </div>
        <div class="layer-actions">
          <template v-if="layer.kind === LAYER_KINDS.COASTLINES">
            <input
              v-model="coastlineColor"
              class="input is-small is-clickable p-0 coastline-color"
              type="color"
              title="Coastline color"
              aria-label="Coastline color"
            />
            <div class="select is-small layer-select">
              <select v-model="coastlineResolution" title="Coastline detail">
                <option :value="COASTLINE_RESOLUTIONS.TEN_M">10m</option>
                <option :value="COASTLINE_RESOLUTIONS.FIFTY_M">50m</option>
              </select>
            </div>
          </template>
          <template v-if="layer.kind === LAYER_KINDS.GRATICULES">
            <div class="select is-small layer-select">
              <select v-model="graticuleSpacing" title="Graticule spacing">
                <option :value="GRATICULE_SPACINGS.FIFTEEN_DEGREES">
                  15&deg;
                </option>
                <option :value="GRATICULE_SPACINGS.THIRTY_DEGREES">
                  30&deg;
                </option>
              </select>
            </div>
          </template>
          <template v-if="layer.kind === LAYER_KINDS.TEXTURE">
            <div class="select is-small layer-select">
              <select
                :value="layer.maskMode"
                title="Land/sea cutout"
                @change="
                  store.updateTextureLayer(layer.id, {
                    maskMode: ($event.target as HTMLSelectElement)
                      .value as typeof layer.maskMode,
                  })
                "
              >
                <option :value="LAND_SEA_MASK_MODES.OFF">All</option>
                <option :value="LAND_SEA_MASK_MODES.LAND">Land</option>
                <option :value="LAND_SEA_MASK_MODES.SEA">Sea</option>
              </select>
            </div>
          </template>
          <template v-if="layer.kind === LAYER_KINDS.GRID">
            <span
              class="tag is-info"
              :class="{ 'is-light': !store.hoverEnabled }"
              >Active data</span
            >
          </template>
          <template v-if="layer.kind === LAYER_KINDS.BASEMAP">
            <div class="select is-small layer-select">
              <select v-model="selectedBasemap" title="Basemap">
                <option
                  v-for="entry in store.basemaps"
                  :key="entry.id"
                  :value="entry.id"
                >
                  {{ entry.name }}
                </option>
              </select>
            </div>
          </template>
          <button
            v-if="LAYER_PROPERTIES[layer.kind].buttons.length >= 1"
            class="button is-small is-light layer-expand-button"
            type="button"
            title="More layer controls"
            :aria-expanded="expandedLayerId === layer.id"
            :aria-label="`More controls for ${layer.name}`"
            @click="toggleExpandedLayer(layer)"
          >
            <span class="icon is-small">
              <i class="fa-solid fa-ellipsis"></i>
            </span>
          </button>
          <button
            class="button is-small is-light"
            :class="{ 'is-info': isLayerVisible(layer) }"
            type="button"
            :disabled="!isLayerAvailable(layer)"
            :title="isLayerVisible(layer) ? 'Hide layer' : 'Show layer'"
            :aria-pressed="isLayerVisible(layer)"
            @click="toggleLayer(layer)"
          >
            <span class="icon is-small">
              <i
                class="fa-solid"
                :class="isLayerVisible(layer) ? 'fa-eye' : 'fa-eye-slash'"
              ></i>
            </span>
          </button>
        </div>
        <div v-if="expandedLayerId === layer.id" class="layer-details">
          <div v-if="layer.geojsonError" class="mb-2">
            <p class="help is-danger" role="status">
              This layer could not be shown: {{ layer.geojsonError.message }}
            </p>
            <button
              v-if="layer.geojsonError.canRetry"
              class="button is-small mt-1"
              type="button"
              @click="retryGeoJsonLayer(layer)"
            >
              Retry
            </button>
          </div>
          <div
            :class="{
              'layer-controls mb-2':
                layer.kind === LAYER_KINDS.GEOJSON || hasPointControls(layer),
            }"
          >
            <label
              v-if="
                LAYER_PROPERTIES[layer.kind].buttons.includes(
                  LAYER_BUTTONS.OPACITY
                )
              "
              class="layer-opacity-control"
            >
              <span class="layer-opacity-header">
                <span>Opacity</span>
                <input
                  class="layer-opacity"
                  type="range"
                  :min="LAYER_OPACITY.MIN"
                  :max="LAYER_OPACITY.MAX"
                  :step="LAYER_OPACITY.STEP"
                  :value="getLayerOpacity(layer)"
                  :aria-label="`${layer.name} opacity`"
                  @input="setLayerOpacity(layer, $event)"
                />
                <span class="tag layer-opacity-value">
                  {{ formatLayerOpacity(layer) }}
                </span>
              </span>
            </label>
            <template v-if="hasPointControls(layer)">
              <label title="Size of the points in sparse regions">
                <span>Max point size</span>
                <input
                  v-model.number="store.pointSizeScale"
                  class="layer-opacity"
                  type="range"
                  :min="POINT_SIZE_SCALE.MIN"
                  :max="POINT_SIZE_SCALE.MAX"
                  :step="POINT_SIZE_SCALE.STEP"
                />
                <span class="tag layer-opacity-value">
                  {{ store.pointSizeScale }}×
                </span>
              </label>
              <label
                title="How much smaller points get where they are dense: 0 not at all, 1 in proportion to their spacing"
              >
                <span>Density scaling</span>
                <input
                  v-model.number="store.pointDensityScaling"
                  class="layer-opacity"
                  type="range"
                  :min="POINT_DENSITY_SCALING.MIN"
                  :max="POINT_DENSITY_SCALING.MAX"
                  :step="POINT_DENSITY_SCALING.STEP"
                />
                <span class="tag layer-opacity-value">
                  {{ store.pointDensityScaling }}
                </span>
              </label>
            </template>
            <template v-if="layer.kind === LAYER_KINDS.GEOJSON">
              <label
                v-if="
                  hasGeoJsonGeometry(layer, 'polygons') ||
                  hasGeoJsonGeometry(layer, 'points')
                "
              >
                <span>Fill</span>
                <input
                  class="geojson-control-wide"
                  type="color"
                  :value="getGeoJsonStyle(layer).fillColor"
                  :aria-label="`${layer.name} fill and point color`"
                  title="Color of polygons and points"
                  @input="setGeoJsonStyle(layer, 'fillColor', $event)"
                />
              </label>
              <label
                v-if="
                  hasGeoJsonGeometry(layer, 'lines') ||
                  hasGeoJsonGeometry(layer, 'polygons')
                "
              >
                <span>Lines</span>
                <input
                  class="geojson-control-wide"
                  type="color"
                  :value="getGeoJsonStyle(layer).strokeColor"
                  :aria-label="`${layer.name} line and outline color`"
                  title="Color of lines and polygon outlines"
                  @input="setGeoJsonStyle(layer, 'strokeColor', $event)"
                />
              </label>
              <label v-if="hasGeoJsonGeometry(layer, 'points')">
                <span>Point size</span>
                <input
                  class="layer-opacity"
                  type="range"
                  :min="GEOJSON_POINT_SIZE.MIN"
                  :max="GEOJSON_POINT_SIZE.MAX"
                  :step="GEOJSON_POINT_SIZE.STEP"
                  :value="getGeoJsonStyle(layer).pointSize"
                  :aria-label="`${layer.name} point size in pixels`"
                  @input="
                    store.updateGeoJsonLayerStyle(layer.id, {
                      pointSize: ($event.target as HTMLInputElement)
                        .valueAsNumber,
                    })
                  "
                />
                <span class="tag layer-opacity-value">
                  {{ getGeoJsonStyle(layer).pointSize }} px
                </span>
              </label>
              <label v-if="layer.geojsonNumericProperties?.length">
                <span>Color by</span>
                <span class="select is-small is-fullwidth geojson-control-wide">
                  <select
                    :value="getGeoJsonStyle(layer).colorBy ?? ''"
                    :aria-label="`${layer.name} property to color by`"
                    @change="setGeoJsonColorBy(layer, $event)"
                  >
                    <option value="">None</option>
                    <option
                      v-for="property in layer.geojsonNumericProperties"
                      :key="property"
                      :value="property"
                    >
                      {{ property }}
                    </option>
                  </select>
                </span>
              </label>
              <template v-if="getGeoJsonStyle(layer).colorBy">
                <label>
                  <span>Colormap</span>
                  <span
                    class="select is-small is-fullwidth geojson-control-wide"
                  >
                    <select
                      :value="getGeoJsonStyle(layer).colormap"
                      :aria-label="`${layer.name} colormap`"
                      @change="setGeoJsonStyle(layer, 'colormap', $event)"
                    >
                      <option
                        v-for="name in COLORMAP_NAMES"
                        :key="name"
                        :value="name"
                      >
                        {{ name }}
                      </option>
                    </select>
                  </span>
                </label>
                <label>
                  <span>Range</span>
                  <span class="is-flex is-gap-0.5 geojson-control-wide">
                    <input
                      class="input is-small geojson-range-bound"
                      type="number"
                      step="any"
                      :value="getGeoJsonStyle(layer).rangeLow ?? ''"
                      :placeholder="geoJsonRangePlaceholder(layer, 'low')"
                      :aria-label="`${layer.name} color range minimum`"
                      title="Minimum (empty: from the data)"
                      @change="setGeoJsonRangeBound(layer, 'rangeLow', $event)"
                    />
                    <input
                      class="input is-small geojson-range-bound"
                      type="number"
                      step="any"
                      :value="getGeoJsonStyle(layer).rangeHigh ?? ''"
                      :placeholder="geoJsonRangePlaceholder(layer, 'high')"
                      :aria-label="`${layer.name} color range maximum`"
                      title="Maximum (empty: from the data)"
                      @change="setGeoJsonRangeBound(layer, 'rangeHigh', $event)"
                    />
                  </span>
                </label>
              </template>
            </template>
          </div>
          <div v-if="layer.kind === LAYER_KINDS.BASEMAP" class="mt-2 is-size-7">
            <label class="checkbox mr-3">
              <input v-model="store.basemapOptions.water" type="checkbox" />
              Water
            </label>
            <label class="checkbox mr-3">
              <input v-model="store.basemapOptions.land" type="checkbox" />
              Land
            </label>
            <label v-if="isVectorBasemap" class="checkbox">
              <input v-model="store.basemapOptions.labels" type="checkbox" />
              Labels
            </label>
          </div>
          <div
            v-if="
              LAYER_PROPERTIES[layer.kind].buttons.includes(
                LAYER_BUTTONS.REMOVE
              ) ||
              LAYER_PROPERTIES[layer.kind].buttons.includes(
                LAYER_BUTTONS.DOWNLOAD
              )
            "
            class="layer-detail-actions"
            :class="
              LAYER_PROPERTIES[layer.kind].buttons.includes(
                LAYER_BUTTONS.OPACITY
              )
                ? 'layer-detail-actions-margin'
                : ''
            "
          >
            <button
              v-if="
                LAYER_PROPERTIES[layer.kind].buttons.includes(
                  LAYER_BUTTONS.DOWNLOAD
                )
              "
              class="button is-small is-light"
              type="button"
              title="Download layer"
              @click="downloadLayer(layer)"
            >
              <span class="icon is-small">
                <i class="fa-solid fa-download"></i>
              </span>
              <span>Download Layer</span>
            </button>
            <button
              v-if="
                LAYER_PROPERTIES[layer.kind].buttons.includes(
                  LAYER_BUTTONS.REMOVE
                )
              "
              class="button is-small is-danger"
              type="button"
              title="Remove layer"
              :aria-label="`Remove ${layer.name}`"
              @click="removeLayer(layer)"
            >
              <span class="icon is-small">
                <i class="fa-solid fa-trash"></i>
              </span>
              <span>Remove Layer</span>
            </button>
          </div>
        </div>
        <div
          v-if="layer.kind === LAYER_KINDS.STREAMLINES && isLayerVisible(layer)"
          class="streamline-components"
        >
          <label>
            <span>U</span>
            <span class="select is-small">
              <select
                :value="vectorComponentValue('u')"
                aria-label="Flow eastward or x component"
                @change="
                  setVectorComponent(
                    'u',
                    ($event.target as HTMLSelectElement).value
                  )
                "
              >
                <option value="">Choose…</option>
                <option
                  v-for="name in vectorVariables"
                  :key="name"
                  :value="name"
                >
                  {{ vectorVariableLabel(name) }}
                </option>
              </select>
            </span>
          </label>
          <label>
            <span>V</span>
            <span class="select is-small">
              <select
                :value="vectorComponentValue('v')"
                aria-label="Flow northward or y component"
                @change="
                  setVectorComponent(
                    'v',
                    ($event.target as HTMLSelectElement).value
                  )
                "
              >
                <option value="">Choose…</option>
                <option
                  v-for="name in vectorVariables"
                  :key="name"
                  :value="name"
                >
                  {{ vectorVariableLabel(name) }}
                </option>
              </select>
            </span>
          </label>
          <label v-if="streamlineLevelInfo" class="streamline-level">
            <span :title="streamlineLevelLabel()">Level</span>
            <span class="select is-small">
              <select
                :value="selectedStreamlineLevelValue()"
                :aria-label="streamlineLevelLabel()"
                @change="
                  setStreamlineLevel(($event.target as HTMLSelectElement).value)
                "
              >
                <option
                  v-for="(value, levelIndex) in streamlineLevelInfo.values"
                  :key="levelIndex"
                  :value="String(value)"
                >
                  {{ formatStreamlineLevel(value) }}
                </option>
              </select>
            </span>
          </label>
          <div class="streamline-magnitude">
            <p
              v-if="store.streamlineIncompatibility"
              class="help is-warning mb-2"
              role="status"
            >
              {{ store.streamlineIncompatibility }}
            </p>
            <button
              class="button is-small is-fullwidth"
              :class="{ 'is-info': store.streamlineMagnitudeRequested }"
              type="button"
              :aria-pressed="store.streamlineMagnitudeRequested"
              :disabled="
                !store.streamlineMagnitudeDerivable &&
                !store.streamlineMagnitudeRequested
              "
              title="Color the background by the strength of the selected vector field"
              @click="
                store.setStreamlineMagnitudeDisplayed(
                  !store.streamlineMagnitudeRequested,
                  true
                )
              "
            >
              Show derived vectorfield magnitude variable
            </button>
          </div>
        </div>
        <RgbControls
          v-if="layer.kind === LAYER_KINDS.RGB && isLayerVisible(layer)"
          class="rgb-layer-controls"
          :model-info="modelInfo"
        />
        <VolumeControls
          v-if="layer.kind === LAYER_KINDS.VOLUME && isLayerVisible(layer)"
          class="volume-controls"
          :model-info="modelInfo"
        />
      </li>
    </ul>
    <SelectRoot
      :model-value="addLayerSelection"
      :options="addLayerOptions"
      :loading="store.gridExportLoading"
      class="add-layer-select"
      data-assembled-select
      @update:model-value="onAddLayerSelection"
    >
      <SelectTrigger aria-label="Add layer">
        <SelectValue placeholder="Add layer…" />
        <SelectTrailingIcon>
          <i class="fa-solid fa-angle-down is-size-5"></i>
        </SelectTrailingIcon>
      </SelectTrigger>

      <SelectPopover>
        <SelectListbox>
          <SelectOption
            v-for="option in addLayerOptions"
            :key="option.value"
            :value="option.value"
            :label="option.label"
            :disabled="option.disabled"
            :aria-description="option.disabledReason"
          >
            <span class="add-layer-option">
              <span class="icon is-small">
                <i class="fa-solid" :class="option.icon"></i>
              </span>
              <span>
                {{ option.label }}
                <span v-if="option.disabledReason" class="is-block is-size-7">
                  {{ option.disabledReason }}
                </span>
              </span>
            </span>
          </SelectOption>
        </SelectListbox>
      </SelectPopover>
    </SelectRoot>
    <input
      ref="fileInput"
      :accept="LAYER_UPLOAD_ACCEPT"
      class="is-hidden"
      type="file"
      @change="onFileSelected"
    />
  </div>
</template>

<style lang="scss" scoped>
.layer-stack {
  border-radius: 4px;
  background: var(--bulma-scheme-main-bis);
}

.layer-entry {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.3rem 0.5rem;
  flex-wrap: wrap;

  &:not(:last-child) {
    border-bottom: 1px solid var(--control-divider);
  }

  &.is-dragging {
    opacity: 0.4;
  }

  &.is-inactive {
    color: var(--bulma-grey);
    background-color: rgba(128, 128, 128, 0.06);
  }

  &.is-inactive .layer-name,
  &.is-inactive > .icon {
    opacity: 0.55;
  }

  &.is-drop-target {
    outline: 2px solid var(--bulma-link);
  }
}

.layer-drag-handle {
  position: relative;
  display: flex;
  align-items: center;
  align-self: stretch;
  flex: 1;
  gap: 0.4rem;
  min-width: 4rem;
  cursor: grab;
  touch-action: none;
}

.layer-progress {
  --bulma-border: var(--bulma-info);
  display: inline-flex;
  align-items: center;
  font-variant-numeric: tabular-nums;
}

.streamline-progress-tooltip {
  // Anchor to the drag handle, outside the layer name's clipped overflow.
  position: absolute;
  bottom: 100%;
  left: 0;
  z-index: 1000;
  visibility: hidden;
  pointer-events: none;
}

.layer-progress:hover .streamline-progress-tooltip,
.layer-progress:focus-visible .streamline-progress-tooltip {
  visibility: visible;
}

.geojson-url-form {
  flex-basis: 100%;
  padding-left: 1.65rem;
}

.streamline-components {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
  flex-basis: 100%;
  padding-left: 1.65rem;

  label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.3rem;
    font-size: 0.75rem;
  }

  .select,
  select {
    width: 100%;
  }

  .streamline-level,
  .streamline-magnitude {
    grid-column: 1 / -1;
  }

  .streamline-magnitude .button {
    height: auto;
    white-space: normal;
  }
}

.volume-controls,
.rgb-layer-controls {
  flex-basis: 100%;
  padding-left: 1.65rem;
}

.layer-name {
  flex: 1;
  min-width: 4rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.layer-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 0.35rem;
}

.layer-expand-button {
  min-width: 2rem;
  font-weight: 700;
}

.layer-details {
  flex-basis: 100%;
  // padding: 0 1.65rem;
}

.layer-detail-actions-margin {
  margin-top: 0.5rem;
}

.layer-detail-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.35rem;
}

.coastline-color {
  width: 2rem;
}

.layer-select select {
  max-width: 7rem;
}

.layer-opacity-control {
  display: block;
  width: 100%;
}

// GeoJSON layers and points: label | control | value rows, opacity first
.layer-controls {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem 0.75rem;
  font-size: 0.75rem;
  font-weight: 700;

  > label {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: center;
  }

  .layer-opacity-header {
    display: contents;
  }
}

.geojson-control-wide {
  grid-column: span 2;
}

.geojson-range-bound {
  min-width: 0;
}

.layer-opacity-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.4rem;
  font-size: 0.75rem;
  font-weight: 700;
}

.layer-opacity {
  width: 100%;
}

.layer-opacity-value {
  min-width: 2.5rem;
  justify-content: center;
}

.add-layer-select {
  width: 100%;
  font-size: 1rem;
  font-family: inherit;
  --vs-min-height: 2rem;
  --vs-padding-y: 0;
  --vs-padding-x: 0.625em;
  --vs-border: 1px solid var(--bulma-border, #dbdbdb);
  --vs-border-radius: 4px;
  --vs-background-color: var(--bulma-scheme-main, #fff);
  --vs-text-color: var(--bulma-text, #363636);
  --vs-placeholder-color: var(--bulma-text-weak, #6b7280);
  --vs-outline-color: rgb(66, 88, 255);
  --vs-outline-width: 3px;
  --vs-trailing-icon-color: var(--bulma-link);
}

:deep([data-select-trigger][aria-expanded="true"]),
:deep([data-select-trigger]:focus-visible) {
  box-shadow: rgba(66, 88, 255, 0.25) 0 0 0 3px;
}

:deep([data-select-value]) {
  line-height: 1;
  height: 100%;
}

:deep([data-select-trailing-icon][data-loading="true"] i) {
  display: none;
}

.add-layer-option {
  display: flex;
  align-items: center;
  gap: 0.5em;
  min-width: 0;
}

:global([data-select-popover]) {
  --vs-border: 1px solid var(--bulma-border, #dbdbdb);
  --vs-border-radius: 4px;
  --vs-text-color: var(--bulma-text, #363636);
  --vs-menu-background-color: var(--bulma-scheme-main, #fff);
  --vs-menu-z-index: 1000;
  --vs-option-hover-background-color: var(--bulma-scheme-main-bis, #fafafa);
  --vs-option-focused-background-color: var(--bulma-scheme-main-ter, #f5f5f5);
  --vs-option-selected-background-color: var(--bulma-info-soft, #eef6fc);
}

@media (max-width: 480px) {
  .volume-controls,
  .rgb-layer-controls,
  .streamline-components,
  .geojson-url-form {
    padding-left: 0;
  }
}
</style>
