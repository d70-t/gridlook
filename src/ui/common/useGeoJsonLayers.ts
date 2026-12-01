import { useLog } from "./useLog.ts";
import { ToastType, useToast } from "./useToast.ts";

import { scanNumericProperties } from "@/lib/layers/geojsonChoropleth.ts";
import {
  deleteGeoJsonLayerData,
  geoJsonUrlLayerId,
  getGeoJsonLayerData,
  getGeoJsonLayerDrawFailure,
  pruneGeoJsonLayerData,
  setGeoJsonLayerData,
} from "@/lib/layers/geojsonLayerData.ts";
import {
  geoJsonLayerNameFromUrl,
  loadGeoJsonLayerFromUrl,
  readGeoJsonLayerFile,
} from "@/lib/layers/geojsonLayerFormats.ts";
import type { TLayerUrlEntry } from "@/store/layerUrlState.ts";
import {
  createGeoJsonLayer,
  LAYER_KINDS,
  useGlobeControlStore,
  type TLayerEntry,
} from "@/store/store.ts";

type TGeoJsonUrlEntry = Extract<
  TLayerUrlEntry,
  { kind: typeof LAYER_KINDS.GEOJSON }
>;

// Layers whose download is running. Module-scoped, so overlapping restores
// (the first load, a hash change, a remount) never fetch a layer twice.
const loadingLayerIds = new Set<string>();

// long enough to read how many features were left out, and why
const WARNING_DURATION = 8000;

/** The stack entry of a `geojson` entry of the `layers` URL parameter. */
export function geoJsonLayerFromUrlEntry(entry: TGeoJsonUrlEntry): TLayerEntry {
  return createGeoJsonLayer(
    geoJsonUrlLayerId(entry.url),
    geoJsonLayerNameFromUrl(entry.url),
    {
      visible: entry.visible,
      opacity: entry.opacity,
      geojsonStyle: entry.style,
      geojsonSourceUrl: entry.url,
    }
  );
}

/**
 * Adding GeoJSON layers from a file, a URL and the `layers` URL parameter.
 * A layer from a URL enters the stack right away and is drawn once its data
 * has arrived. A failed download is shown as a toast and leaves the layer in
 * the stack with its error, so the link still holds it and it can be retried.
 */
// eslint-disable-next-line max-lines-per-function
export function useGeoJsonLayers() {
  const store = useGlobeControlStore();
  const { logError } = useLog();
  const { addToast } = useToast();

  function findLayer(id: string) {
    return store.layerStack.find((layer) => layer.id === id);
  }

  // one toast per load for the features that were left out
  function showWarning(name: string, warning: string | undefined) {
    if (warning) {
      addToast(`GeoJSON layer "${name}"`, {
        detail: warning,
        duration: WARNING_DURATION,
        type: ToastType.WARNING,
      });
    }
  }

  async function loadLayerData(id: string, url: string) {
    const loaded = getGeoJsonLayerData(id);
    if (loaded) {
      store.setGeoJsonLayerLoaded(id, scanNumericProperties(loaded));
      return;
    }
    const failure = getGeoJsonLayerDrawFailure(id);
    if (failure) {
      store.setGeoJsonLayerError(id, { message: failure, canRetry: false });
      return;
    }
    if (loadingLayerIds.has(id)) {
      return;
    }
    loadingLayerIds.add(id);
    try {
      const { data, warning } = await loadGeoJsonLayerFromUrl(url);
      // not if the layer was removed meanwhile
      if (findLayer(id)) {
        setGeoJsonLayerData(id, data);
        store.setGeoJsonLayerLoaded(id, scanNumericProperties(data));
        showWarning(geoJsonLayerNameFromUrl(url), warning);
      }
    } catch (error) {
      logError(error, `Couldn't load ${url} as a GeoJSON layer`);
      store.setGeoJsonLayerError(id, {
        message: error instanceof Error ? error.message : String(error),
        canRetry: true,
      });
    } finally {
      loadingLayerIds.delete(id);
    }
  }

  /**
   * Loads the data of the stack's URL layers that have none yet and drops
   * the data of layers no longer in the stack. Failed layers wait for
   * retryGeoJsonLayer; one that could not be drawn stays failed also when
   * the stack was rebuilt meanwhile.
   */
  function loadGeoJsonLayers() {
    const layers = store.layerStack.filter(
      (layer) => layer.kind === LAYER_KINDS.GEOJSON
    );
    pruneGeoJsonLayerData(layers.map((layer) => layer.id));
    for (const layer of layers) {
      if (
        layer.geojsonSourceUrl &&
        !layer.geojsonNumericProperties &&
        !layer.geojsonError
      ) {
        void loadLayerData(layer.id, layer.geojsonSourceUrl);
      }
    }
  }

  /** Downloads a failed URL layer again. */
  function retryGeoJsonLayer(layer: TLayerEntry) {
    if (layer.geojsonSourceUrl) {
      deleteGeoJsonLayerData(layer.id);
      store.setGeoJsonLayerError(layer.id, undefined);
      void loadLayerData(layer.id, layer.geojsonSourceUrl);
    }
  }

  // where the layer of a `layers` entry is in the stack, or -1
  function stackIndex(entry: TLayerUrlEntry) {
    return store.layerStack.findIndex((item) =>
      entry.kind === LAYER_KINDS.GEOJSON
        ? item.id === geoJsonUrlLayerId(entry.url)
        : item.kind === entry.kind
    );
  }

  /**
   * Makes the stack's URL layers those of a changed `layers` parameter: gone
   * ones are removed, kept ones take its settings without a new download and
   * new ones are added above the layer that follows them in the parameter.
   * The URL layers then take the places URL layers have in the stack, in the
   * order of the parameter. Layers from files stay, and the other kinds stay
   * where they are (they follow the parameter with the next dataset).
   */
  function applyGeoJsonLayersParam(entries: TLayerUrlEntry[]) {
    const wanted = entries.flatMap((entry) =>
      entry.kind === LAYER_KINDS.GEOJSON ? [geoJsonUrlLayerId(entry.url)] : []
    );
    for (const layer of [...store.layerStack]) {
      if (layer.geojsonSourceUrl && !wanted.includes(layer.id)) {
        store.removeLayer(layer.id);
      }
    }
    // bottom to top, so the layers a new one is placed above are in place
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      if (entry.kind !== LAYER_KINDS.GEOJSON) {
        continue;
      }
      const layer = geoJsonLayerFromUrlEntry(entry);
      const existing = findLayer(layer.id);
      if (existing) {
        existing.visible = layer.visible;
        existing.opacity = layer.opacity;
        existing.geojsonStyle = layer.geojsonStyle;
        continue;
      }
      let position = store.layerStack.length;
      for (const below of entries.slice(index + 1)) {
        if (stackIndex(below) !== -1) {
          position = stackIndex(below);
          break;
        }
      }
      store.addGeoJsonLayer(layer);
      store.moveLayer(layer.id, position);
    }
    const ordered = wanted.map((id) => findLayer(id)!);
    let next = 0;
    for (const [index, layer] of store.layerStack.entries()) {
      if (layer.geojsonSourceUrl) {
        store.layerStack[index] = ordered[next++];
      }
    }
    loadGeoJsonLayers();
  }

  async function addGeoJsonLayerFromFile(file: File) {
    try {
      const { data, warning } = await readGeoJsonLayerFile(file);
      const id = crypto.randomUUID();
      setGeoJsonLayerData(id, data);
      store.addGeoJsonLayer(
        createGeoJsonLayer(id, file.name, {
          geojsonNumericProperties: scanNumericProperties(data),
        })
      );
      showWarning(file.name, warning);
    } catch (error) {
      logError(error, `Couldn't load "${file.name}" as a GeoJSON layer`);
    }
  }

  /** False when the URL already is a layer. A failed one is tried again. */
  function addGeoJsonLayerFromUrl(url: string) {
    const id = geoJsonUrlLayerId(url);
    const existing = findLayer(id);
    if (existing?.geojsonError) {
      retryGeoJsonLayer(existing);
      return true;
    }
    if (existing) {
      return false;
    }
    store.addGeoJsonLayer(
      createGeoJsonLayer(id, geoJsonLayerNameFromUrl(url), {
        geojsonSourceUrl: url,
      })
    );
    void loadLayerData(id, url);
    return true;
  }

  return {
    addGeoJsonLayerFromFile,
    addGeoJsonLayerFromUrl,
    applyGeoJsonLayersParam,
    loadGeoJsonLayers,
    retryGeoJsonLayer,
  };
}
