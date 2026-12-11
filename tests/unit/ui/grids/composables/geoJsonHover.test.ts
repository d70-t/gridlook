import type { FeatureCollection } from "geojson";
import { beforeEach, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null });

const { createPinia, setActivePinia } = await import("pinia");
const { pruneGeoJsonLayerData, setGeoJsonLayerData } =
  await import("@/lib/layers/geojsonLayerData.ts");
const { createGeoJsonLayer, useGlobeControlStore } =
  await import("@/store/store.ts");
const { updateHoveredGeoJsonFeature } =
  await import("@/ui/grids/composables/geoJsonHover.ts");

const square: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { name: "Amery" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
            [0, 0],
          ],
        ],
      },
    },
  ],
};

const station: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: null,
      geometry: { type: "Point", coordinates: [5, 5] },
    },
  ],
};

const pointer = (lat: number, lon: number) => ({
  lat,
  lon,
  screenX: 100,
  screenY: 200,
});

beforeEach(() => {
  setActivePinia(createPinia());
  pruneGeoJsonLayerData([]);
});

it("publishes the feature of the topmost visible layer under the pointer", () => {
  const store = useGlobeControlStore();
  setGeoJsonLayerData("basins", square);
  setGeoJsonLayerData("stations", station);
  store.addGeoJsonLayer(createGeoJsonLayer("basins", "basins.geojson"));
  store.addGeoJsonLayer(createGeoJsonLayer("stations", "stations.geojson"));
  // still downloading: in the stack, but without data
  store.addGeoJsonLayer(createGeoJsonLayer("pending", "pending.geojson"));
  // one pixel covers a tenth of a degree
  store.metersPerPixel = 11119.5;

  updateHoveredGeoJsonFeature(store, pointer(5.3, 5.3));
  expect(store.hoveredGeoJsonFeature).toEqual({
    layerId: "stations",
    layerName: "stations.geojson",
    properties: {},
    screenX: 100,
    screenY: 200,
  });

  // further than the point's radius plus the tolerance: the fill below
  updateHoveredGeoJsonFeature(store, pointer(7, 7));
  expect(store.hoveredGeoJsonFeature).toMatchObject({
    layerId: "basins",
    properties: { name: "Amery" },
  });

  store.toggleLayerVisibility("stations");
  updateHoveredGeoJsonFeature(store, pointer(5.3, 5.3));
  expect(store.hoveredGeoJsonFeature?.layerId).toBe("basins");

  updateHoveredGeoJsonFeature(store, pointer(20, 20));
  expect(store.hoveredGeoJsonFeature).toBeUndefined();

  updateHoveredGeoJsonFeature(store, pointer(7, 7));
  updateHoveredGeoJsonFeature(store, null);
  expect(store.hoveredGeoJsonFeature).toBeUndefined();
});

it("survives a layer whose geometry cannot be searched", () => {
  const store = useGlobeControlStore();
  // not what parseGeoJson lets through
  setGeoJsonLayerData("broken", {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: [[0, 0], 5, [1, 1]] as number[][],
        },
      },
    ],
  });
  setGeoJsonLayerData("basins", square);
  store.addGeoJsonLayer(createGeoJsonLayer("basins", "basins.geojson"));
  store.addGeoJsonLayer(createGeoJsonLayer("broken", "broken.geojson"));

  expect(() => updateHoveredGeoJsonFeature(store, pointer(7, 7))).not.toThrow();
  // the layers below are still searched
  expect(store.hoveredGeoJsonFeature?.layerId).toBe("basins");
});
