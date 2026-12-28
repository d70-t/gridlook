import {
  useBroadcastChannel,
  useEventListener,
  useIntervalFn,
  useTimeoutFn,
  until,
} from "@vueuse/core";
import { storeToRefs } from "pinia";
import { ref, watch, computed, onMounted, type Ref } from "vue";

import {
  getLocalNetCDF,
  isLocalNetCDFSource,
  registerLocalNetCDF,
} from "@/lib/data/localNetCDF.ts";
import {
  getLocalZarrFiles,
  isLocalZarrSource,
  setLocalZarrFiles,
} from "@/lib/data/localZarr.ts";
import {
  PRESENTER_CHANNEL,
  PresenterRole,
  type TPresenterMessage,
  type TPresenterRole,
  type TPresenterStatePayload,
} from "@/lib/types/presenterSync.ts";
import { useUrlParameterStore } from "@/store/paramStore.ts";
import { useGlobeControlStore } from "@/store/store.ts";

const presenterRole: Ref<TPresenterRole | null> = ref(null);
const presenterWindowOpen = ref(false);
let presenterWindow: Window | null = null;

// The controller answers "display-ready" right away, so this only runs out
// when the display was reloaded after the controller window was closed.
const LOCAL_DATA_TIMEOUT_MS = 5000;
const receivedLocalSource = ref<string | null>(null);

function getHashSource(hash: string) {
  return hash.substring(1).split("::")[0];
}

/** In display mode, wait until the controller has sent the files of a local source. */
export async function waitForLocalSource(source: string) {
  if (
    !isDisplayMode.value ||
    (!isLocalNetCDFSource(source) && !isLocalZarrSource(source))
  ) {
    return;
  }
  await until(receivedLocalSource).toBe(source, {
    timeout: LOCAL_DATA_TIMEOUT_MS,
  });
}

/** Whether the current window is in "display" mode (no controls, receives state). */
export const isDisplayMode = computed(
  () => presenterRole.value === PresenterRole.DISPLAY
);
export const isPresenterActive = computed(
  () =>
    presenterRole.value === PresenterRole.CONTROLLER &&
    presenterWindowOpen.value
);

/**
 * Activate presenter sync. Call once from a top-level component (e.g. GlobeView).
 *
 * - "controller": watches store changes and broadcasts them.
 * - "display":    listens for incoming state and patches the stores.
 */
/* eslint-disable-next-line max-lines-per-function */
export function usePresenterSync(
  // the local name of the controller's varname (the display's own level)
  localVarname: (varname: string) => string = (varname) => varname
) {
  const store = useGlobeControlStore();
  const urlParameterStore = useUrlParameterStore();

  const {
    varnameSelector,
    colormap,
    invertColormap,
    posterizeLevels,
    userBoundsLow,
    userBoundsHigh,
    projectionMode,
    projectionCenter,
    isRotating,
    showCoastLines,
    showGraticules,
    coastlineResolution,
    coastlineColor,
    graticuleSpacing,
    dimSlidersValues,
    selection,
    levelWhole,
    levelRangeShared,
    northLocked,
  } = storeToRefs(store);

  const {
    paramCameraPx,
    paramCameraPy,
    paramCameraAlt,
    paramCameraBearing,
    paramGridType,
  } = storeToRefs(urlParameterStore);

  const { data, post } = useBroadcastChannel<
    TPresenterMessage,
    TPresenterMessage
  >({
    name: PRESENTER_CHANNEL,
  });

  const {
    pause: stopMonitoringPresenterWindow,
    resume: startMonitoringPresenterWindow,
  } = useIntervalFn(
    () => {
      const isOpen = presenterWindow !== null && !presenterWindow.closed;
      presenterWindowOpen.value = isOpen;
      if (isOpen) {
        return;
      }
      presenterWindow = null;
      if (presenterRole.value === PresenterRole.CONTROLLER) {
        presenterRole.value = null;
      }
      stopMonitoringPresenterWindow();
    },
    500,
    { immediate: false }
  );

  const { start: scheduleInitialSync } = useTimeoutFn(
    () => {
      if (isPresenterActive.value) {
        sendFullState();
      }
    },
    1500,
    { immediate: false }
  );

  /** Gather the full current state for broadcasting. */
  function gatherState(opts?: {
    includeProjectionCenter?: boolean;
    includeDimSlidersValues?: boolean;
  }): TPresenterStatePayload {
    return {
      varnameSelector: varnameSelector.value,
      colormap: colormap.value,
      invertColormap: invertColormap.value,
      posterizeLevels: posterizeLevels.value,
      userBoundsLow: userBoundsLow.value,
      userBoundsHigh: userBoundsHigh.value,
      projectionMode: projectionMode.value,
      projectionCenter: opts?.includeProjectionCenter
        ? gatherProjectionCenter()
        : undefined,
      isRotating: isRotating.value,
      showCoastLines: showCoastLines.value,
      showGraticules: showGraticules.value,
      coastlineResolution: coastlineResolution.value,
      coastlineColor: coastlineColor.value,
      graticuleSpacing: graticuleSpacing.value,
      dimSlidersValues: opts?.includeDimSlidersValues
        ? gatherDimSlidersValues()
        : undefined,
      selection:
        selection.value && "low" in selection.value
          ? { low: selection.value.low, high: selection.value.high }
          : undefined,
      levelWhole: levelWhole.value,
      levelRangeShared: levelRangeShared.value ?? null,
      northLocked: northLocked.value,
      paramCameraPx: paramCameraPx.value ?? "",
      paramCameraPy: paramCameraPy.value ?? "",
      paramCameraAlt: paramCameraAlt.value ?? "",
      paramCameraBearing: paramCameraBearing.value ?? "",
      paramGridType: paramGridType.value,
    };
  }

  function gatherProjectionCenter() {
    return projectionCenter.value
      ? { ...projectionCenter.value }
      : { lat: 0, lon: 0 };
  }

  function gatherDimSlidersValues() {
    return [...dimSlidersValues.value];
  }

  /** Broadcast the current hash, plus the File(s) if it is a local source. */
  function postNavigate() {
    const source = getHashSource(location.hash);
    const localData = isLocalNetCDFSource(source)
      ? getLocalNetCDF(source)
      : getLocalZarrFiles(source);
    post({ type: "navigate", hash: location.hash, localData });
  }

  function registerLocalData(
    hash: string,
    localData: File | Map<string, File>
  ) {
    const source = getHashSource(hash);
    if (localData instanceof File) {
      registerLocalNetCDF(localData, source);
    } else {
      setLocalZarrFiles(source, localData);
    }
    receivedLocalSource.value = source;
  }

  function sendFullState() {
    postNavigate();
    post({
      type: "full-state",
      payload: gatherState({
        includeProjectionCenter: true,
        includeDimSlidersValues: true,
      }),
    });
  }

  /** Apply incoming globe-control fields to the local store. */
  function applyGlobeState(payload: TPresenterStatePayload) {
    if (payload.varnameSelector !== undefined) {
      varnameSelector.value = localVarname(payload.varnameSelector);
    }
    if (payload.colormap !== undefined) {
      colormap.value = payload.colormap as typeof colormap.value;
    }
    if (payload.invertColormap !== undefined) {
      invertColormap.value = payload.invertColormap;
    }
    if (payload.posterizeLevels !== undefined) {
      posterizeLevels.value = payload.posterizeLevels;
    }
    if (payload.userBoundsLow !== undefined) {
      userBoundsLow.value = payload.userBoundsLow;
    }
    if (payload.userBoundsHigh !== undefined) {
      userBoundsHigh.value = payload.userBoundsHigh;
    }
    applyLayerState(payload);
    if (payload.projectionMode !== undefined) {
      projectionMode.value =
        payload.projectionMode as typeof projectionMode.value;
    }
    // Skip projectionCenter while rotating — the display runs its own loop.
    if (payload.projectionCenter !== undefined && !store.isRotating) {
      projectionCenter.value = payload.projectionCenter;
    }
    if (payload.isRotating !== undefined) {
      isRotating.value = payload.isRotating;
    }
    if (payload.dimSlidersValues !== undefined) {
      dimSlidersValues.value = payload.dimSlidersValues;
    }
    if (payload.selection !== undefined) {
      selection.value = payload.selection;
    }
    if (payload.levelWhole !== undefined) {
      levelWhole.value = payload.levelWhole;
    }
    if (payload.levelRangeShared !== undefined) {
      levelRangeShared.value = payload.levelRangeShared ?? undefined;
    }
    if (payload.northLocked !== undefined) {
      northLocked.value = payload.northLocked;
    }
  }

  function applyLayerState(payload: TPresenterStatePayload) {
    if (payload.showCoastLines !== undefined) {
      showCoastLines.value = payload.showCoastLines;
    }
    if (payload.showGraticules !== undefined) {
      showGraticules.value = payload.showGraticules;
    }
    if (payload.coastlineResolution !== undefined) {
      coastlineResolution.value =
        payload.coastlineResolution as typeof coastlineResolution.value;
    }
    if (payload.coastlineColor !== undefined) {
      coastlineColor.value = payload.coastlineColor;
    }
    if (payload.graticuleSpacing !== undefined) {
      graticuleSpacing.value =
        payload.graticuleSpacing as typeof graticuleSpacing.value;
    }
  }

  /** Apply incoming URL-parameter fields to the local store. */
  function applyUrlParams(payload: TPresenterStatePayload) {
    if (payload.paramCameraPx !== undefined) {
      paramCameraPx.value = payload.paramCameraPx || undefined;
    }
    if (payload.paramCameraPy !== undefined) {
      paramCameraPy.value = payload.paramCameraPy || undefined;
    }
    if (payload.paramCameraAlt !== undefined) {
      paramCameraAlt.value = payload.paramCameraAlt || undefined;
    }
    if (payload.paramCameraBearing !== undefined) {
      paramCameraBearing.value = payload.paramCameraBearing || undefined;
    }
    if (payload.paramGridType !== undefined) {
      paramGridType.value = payload.paramGridType || undefined;
    }
  }

  /** Apply an incoming state payload to the local stores. */
  function applyState(payload: TPresenterStatePayload) {
    applyGlobeState(payload);
    applyUrlParams(payload);
  }

  function applyProjectionCenter(center: { lat: number; lon: number }) {
    projectionCenter.value = center;
  }

  function applyDimSlidersValues(values: (number | null)[]) {
    dimSlidersValues.value = values;
  }

  // ── Display side: react to incoming messages ──────────────────────────
  // When the display window is navigating to a new dataset, we must
  // ignore state-update messages until the dataset has finished loading.
  // Otherwise the controller's intermediate store changes (e.g. new varname)
  // arrive before datasources are available, causing crashes.
  let navigating = false;

  watch(
    () => store.loading,
    (loading) => {
      if (!loading && navigating) {
        navigating = false;
      }
    }
  );

  watch(data, (msg) => {
    if (msg?.type === "display-ready") {
      if (presenterRole.value === PresenterRole.CONTROLLER) {
        postNavigate();
      }
      return;
    }
    if (!msg || presenterRole.value !== PresenterRole.DISPLAY) {
      return;
    }
    if (msg.type === "navigate") {
      // Register before changing the hash so the new source finds its files.
      if (msg.localData) {
        registerLocalData(msg.hash, msg.localData);
      }
      // Only set the navigation guard if the hash actually differs.
      // If the hash is the same (e.g. initial open), no hashchange fires
      // and loading never cycles, so we must not block state updates.
      if (location.hash !== msg.hash) {
        navigating = true;
        location.hash = msg.hash;
      }
    } else if (
      (msg.type === "state-update" || msg.type === "full-state") &&
      !navigating
    ) {
      applyState(msg.payload);
    } else if (msg.type === "projection-center-update" && !navigating) {
      applyProjectionCenter(msg.projectionCenter);
    } else if (msg.type === "dim-sliders-update" && !navigating) {
      applyDimSlidersValues(msg.dimSlidersValues);
    }
  });

  // ── Controller side: broadcast hash changes (new dataset) ─────────────
  useEventListener(window, "hashchange", () => {
    if (presenterRole.value !== PresenterRole.CONTROLLER) {
      return;
    }
    postNavigate();
  });

  // ── Display side: ask the controller for local files on (re)load ──────
  // Registered after useBroadcastChannel's own onMounted, so the channel exists.
  onMounted(() => {
    if (presenterRole.value === PresenterRole.DISPLAY) {
      post({ type: "display-ready" });
    }
  });

  // ── Controller side: broadcast on store changes ───────────────────────
  let broadcasting = false;

  function broadcastState(payload: TPresenterStatePayload) {
    if (presenterRole.value !== PresenterRole.CONTROLLER || broadcasting) {
      return;
    }
    broadcasting = true;
    post({ type: "state-update", payload });
    broadcasting = false;
  }

  function broadcastProjectionCenter() {
    if (presenterRole.value !== PresenterRole.CONTROLLER || broadcasting) {
      return;
    }
    broadcasting = true;
    post({
      type: "projection-center-update",
      projectionCenter: gatherProjectionCenter(),
    });
    broadcasting = false;
  }

  function broadcastDimSlidersValues() {
    if (presenterRole.value !== PresenterRole.CONTROLLER || broadcasting) {
      return;
    }
    broadcasting = true;
    post({
      type: "dim-sliders-update",
      dimSlidersValues: gatherDimSlidersValues(),
    });
    broadcasting = false;
  }

  // Watch every field that should be synced.
  const fieldsToWatch = [
    () => varnameSelector.value,
    () => colormap.value,
    () => invertColormap.value,
    () => posterizeLevels.value,
    () => userBoundsLow.value,
    () => userBoundsHigh.value,
    () => projectionMode.value,
    () => isRotating.value,
    () => showCoastLines.value,
    () => showGraticules.value,
    () => coastlineResolution.value,
    () => coastlineColor.value,
    () => graticuleSpacing.value,
    () => JSON.stringify(selection.value),
    () => levelWhole.value,
    () => levelRangeShared.value,
    () => northLocked.value,
    () => paramCameraPx.value,
    () => paramCameraPy.value,
    () => paramCameraAlt.value,
    () => paramCameraBearing.value,
    () => paramGridType.value,
  ];

  watch(fieldsToWatch, () => {
    if (presenterRole.value === PresenterRole.CONTROLLER) {
      if (varnameSelector.value && varnameSelector.value !== "-") {
        broadcastState(gatherState());
      }
    }
  });

  // Sync projectionCenter through a dedicated message so flat panning does not
  // rebroadcast unrelated state and trigger extra watchers in the display.
  watch(
    () => JSON.stringify(projectionCenter.value),
    () => {
      if (presenterRole.value === PresenterRole.CONTROLLER) {
        broadcastProjectionCenter();
      }
    }
  );

  // Sync dim slider updates separately so they do not rebroadcast unrelated
  // state and trigger extra store writes in the display.
  watch(
    () => JSON.stringify(dimSlidersValues.value),
    () => {
      if (
        presenterRole.value === PresenterRole.CONTROLLER &&
        dimSlidersValues.value.length > 0
      ) {
        broadcastDimSlidersValues();
      }
    }
  );

  // When rotation stops, send one final sync so both windows align.
  watch(
    () => isRotating.value,
    (rotating) => {
      if (!rotating && presenterRole.value === PresenterRole.CONTROLLER) {
        broadcastProjectionCenter();
      }
    }
  );

  /** Open a new browser window in display mode with the same dataset. */
  function openDisplayWindow() {
    if (presenterWindow && !presenterWindow.closed) {
      presenterRole.value = PresenterRole.CONTROLLER;
      presenterWindowOpen.value = true;
      presenterWindow.focus();
      sendFullState();
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.set("mode", PresenterRole.DISPLAY);
    const width = Math.round(screen.width * 0.8);
    const height = Math.round(screen.height * 0.8);
    const left = Math.round((screen.width - width) / 2);
    const top = Math.round((screen.height - height) / 2);
    const features = `popup,width=${width},height=${height},left=${left},top=${top}`;
    const nextPresenterWindow = window.open(
      url.toString(),
      "gridlook-display",
      features
    );
    if (!nextPresenterWindow) {
      presenterWindow = null;
      presenterWindowOpen.value = false;
      presenterRole.value = null;
      return;
    }

    presenterWindow = nextPresenterWindow;
    presenterWindowOpen.value = true;
    presenterRole.value = PresenterRole.CONTROLLER;
    startMonitoringPresenterWindow();

    // Send full state so the display window starts in sync
    scheduleInitialSync();
  }

  function closeDisplayWindow() {
    if (presenterWindow && !presenterWindow.closed) {
      presenterWindow.close();
    }
    presenterWindow = null;
    presenterWindowOpen.value = false;
    if (presenterRole.value === PresenterRole.CONTROLLER) {
      presenterRole.value = null;
    }
    stopMonitoringPresenterWindow();
  }

  function toggleDisplayWindow() {
    if (isPresenterActive.value) {
      closeDisplayWindow();
      return;
    }
    openDisplayWindow();
  }

  /** Activate display mode (called when ?mode=display is detected). */
  function enterDisplayMode() {
    presenterRole.value = PresenterRole.DISPLAY;
  }

  return {
    openDisplayWindow,
    toggleDisplayWindow,
    enterDisplayMode,
    isPresenterActive,
    isDisplayMode,
  };
}
