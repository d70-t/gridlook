// In-memory registry of the GeoJSON behind GeoJSON layers, keyed by layer id.
// The layer entry in the store carries only the id, like texture layers keep
// their blobs out of the stack: the collection is render-only input, and deep
// reactivity over its coordinate arrays would be wasted work and change its
// identity, which the pick-index and choropleth caches are keyed on.

import type { FeatureCollection } from "geojson";

const GEOJSON_URL_LAYER_ID_PREFIX = "geojson:";

const geoJsonLayerData = new Map<string, FeatureCollection>();

// Why the data of a layer could not be drawn. Kept apart from the stack,
// which is rebuilt from the URL with every dataset: the same data would fail
// the same way, after the same download and the same work.
const geoJsonLayerDrawFailures = new Map<string, string>();

// A layer loaded from a URL is identified by that URL, so its data is found
// again when the layer stack is rebuilt from the URL hash.
export function geoJsonUrlLayerId(url: string) {
  return GEOJSON_URL_LAYER_ID_PREFIX + url;
}

export function setGeoJsonLayerData(id: string, data: FeatureCollection) {
  geoJsonLayerData.set(id, data);
}

export function getGeoJsonLayerData(id: string) {
  return geoJsonLayerData.get(id);
}

/** Drops the data of a layer that could not be drawn and keeps the reason. */
export function setGeoJsonLayerDrawFailure(id: string, reason: string) {
  geoJsonLayerData.delete(id);
  geoJsonLayerDrawFailures.set(id, reason);
}

export function getGeoJsonLayerDrawFailure(id: string) {
  return geoJsonLayerDrawFailures.get(id);
}

export function deleteGeoJsonLayerData(id: string) {
  geoJsonLayerData.delete(id);
  geoJsonLayerDrawFailures.delete(id);
}

/** Drops the data of every layer not listed. */
export function pruneGeoJsonLayerData(keepIds: string[]) {
  for (const id of [
    ...geoJsonLayerData.keys(),
    ...geoJsonLayerDrawFailures.keys(),
  ]) {
    if (!keepIds.includes(id)) {
      deleteGeoJsonLayerData(id);
    }
  }
}
