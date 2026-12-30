import type { Feature } from "geojson";

import type { THoverGeoPoint } from "./gridHoverUtils.ts";

import { getGeoJsonLayerData } from "@/lib/layers/geojsonLayerData.ts";
import { findGeoJsonFeatureAtPoint } from "@/lib/layers/geojsonPicking.ts";
import {
  LAYER_KINDS,
  type THoveredGeoJsonFeature,
  type TLayerEntry,
  type useGlobeControlStore,
} from "@/store/store.ts";
import { METERS_PER_DEGREE } from "@/utils/earth.ts";

// How close the pointer has to be to a line, or to the rim of a point.
const PICK_TOLERANCE_PIXELS = 4;

/**
 * The feature of the topmost visible GeoJSON layer under the hovered point
 * (found by the scene raycaster), for the feature-properties readout.
 */
function findHoveredGeoJsonFeature(
  layerStack: TLayerEntry[],
  point: THoverGeoPoint | null,
  metersPerPixel = 0
): THoveredGeoJsonFeature | undefined {
  if (!point) {
    return undefined;
  }
  // the stack is ordered top -> bottom, so the first hit wins
  for (const layer of layerStack) {
    const data =
      layer.kind === LAYER_KINDS.GEOJSON && layer.visible
        ? getGeoJsonLayerData(layer.id)
        : undefined;
    if (!data) {
      continue;
    }
    // ponytail: pixels become degrees at the scale below the camera, which
    // is off towards the rim of the globe and the edges of a flat map; the
    // scale at the pointer (metersPerPixelAt) would be exact.
    const tolerancePixels =
      PICK_TOLERANCE_PIXELS + (layer.geojsonStyle?.pointSize ?? 0) / 2;
    let feature: Feature | null = null;
    try {
      feature = findGeoJsonFeatureAtPoint(
        data,
        point.lat,
        point.lon,
        (tolerancePixels * metersPerPixel) / METERS_PER_DEGREE
      );
    } catch {
      // This runs on every pointer move, ahead of the data grid's readout:
      // a layer that cannot be searched has no feature there, no more.
    }
    if (feature) {
      return {
        layerId: layer.id,
        layerName: layer.name,
        properties: (feature.properties ?? {}) as Record<string, unknown>,
        screenX: point.screenX,
        screenY: point.screenY,
      };
    }
  }
  return undefined;
}

/** Publishes the feature under the hovered point, or none without a point. */
export function updateHoveredGeoJsonFeature(
  store: ReturnType<typeof useGlobeControlStore>,
  point: THoverGeoPoint | null
) {
  store.setHoveredGeoJsonFeature(
    findHoveredGeoJsonFeature(store.layerStack, point, store.metersPerPixel)
  );
}
