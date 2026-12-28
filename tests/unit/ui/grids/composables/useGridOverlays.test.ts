import type { FeatureCollection } from "geojson";
import * as THREE from "three";
import { beforeEach, expect, it, vi } from "vitest";
import { computed, effectScope, nextTick, ref } from "vue";

import { ResourceCache } from "@/lib/layers/ResourceCache.ts";
import type { TProjectionType } from "@/lib/projection/projectionUtils.ts";

vi.stubGlobal("localStorage", { getItem: () => null });

const layerMocks = vi.hoisted(() => ({
  getTexture: vi.fn(),
  createImageLayerTexture: vi.fn(),
}));
vi.mock("@/lib/layers/textureStore.ts", () => ({
  getTexture: layerMocks.getTexture,
}));
vi.mock("@/lib/layers/equirectLayer.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  createImageLayerTexture: layerMocks.createImageLayerTexture,
}));

const { createPinia, setActivePinia } = await import("pinia");
const {
  getGeoJsonLayerData,
  getGeoJsonLayerDrawFailure,
  pruneGeoJsonLayerData,
  setGeoJsonLayerData,
} = await import("@/lib/layers/geojsonLayerData.ts");
const { ProjectionHelper, PROJECTION_TYPES } =
  await import("@/lib/projection/projectionUtils.ts");
const { availableColormaps } = await import("@/lib/shaders/colormapShaders.ts");
const { createGeoJsonLayer, useGlobeControlStore } =
  await import("@/store/store.ts");
const { GLOBAL_TEXTURE_BOUNDS, LAND_SEA_MASK_MODES } =
  await import("@/lib/layers/equirectLayer.ts");
const { useToast } = await import("@/ui/common/useToast.ts");
const { useGridOverlays } =
  await import("@/ui/grids/composables/useGridOverlays.ts");

// one feature of every kind of geometry, with a value to colour by
const mixed: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { value: 1 },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: { value: 3 },
      geometry: {
        type: "LineString",
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
    {
      type: "Feature",
      properties: { value: 5 },
      geometry: { type: "Point", coordinates: [2, 2] },
    },
    {
      type: "Feature",
      properties: {},
      geometry: { type: "Point", coordinates: [3, 3] },
    },
  ],
};

const points: FeatureCollection = {
  type: "FeatureCollection",
  features: [mixed.features[2]],
};

type TPart = {
  material: THREE.ShaderMaterial;
  geometry: THREE.BufferGeometry;
  renderOrder: number;
};

function setup() {
  const store = useGlobeControlStore();
  const scene = new THREE.Scene();
  const projection = ref<TProjectionType>(
    PROJECTION_TYPES.NEARSIDE_PERSPECTIVE
  );
  const scope = effectScope();
  const overlays = scope.run(() =>
    useGridOverlays({
      projectionHelper: computed(
        () => new ProjectionHelper(projection.value, { lat: 0, lon: 0 })
      ),
      showCoastLines: ref(false),
      showGraticules: ref(false),
      getScene: () => scene,
      getCamera: () => undefined,
      getRenderer: () => undefined,
      redraw: vi.fn(),
    })
  )!;
  const group = (id: string) => scene.getObjectByName(`geoJsonLayer:${id}`);
  const part = (
    id: string,
    type: typeof THREE.Mesh | typeof THREE.LineSegments | typeof THREE.Points
  ) =>
    group(id)?.children.find((child) => child instanceof type) as unknown as
      TPart | undefined;
  return { store, scene, projection, scope, overlays, group, part };
}

beforeEach(() => {
  vi.clearAllMocks();
  setActivePinia(createPinia());
  pruneGeoJsonLayerData([]);
});

it("recolors the existing coastline without rebuilding it", async () => {
  const { store, overlays, scene, scope } = setup();
  using load = vi.spyOn(ResourceCache, "loadGeoJSON");
  load.mockResolvedValueOnce({
    type: "FeatureCollection",
    features: [mixed.features[1]],
  });
  await overlays.updateCoastlines();
  const coast = scene.getObjectByName("coastlines") as THREE.LineSegments;
  const { lineColor } = (coast.material as THREE.ShaderMaterial).uniforms;
  const color = () => lineColor.value.getHexString(THREE.LinearSRGBColorSpace);
  expect(color()).toBe("ffffff");

  store.coastlineColor = "#334455";
  await nextTick();
  expect(load).toHaveBeenCalledOnce();
  expect(scene.getObjectByName("coastlines")).toBe(coast);
  expect(color()).toBe("334455");
  scope.stop();
});

it("draws a GeoJSON layer as fills, lines and points, styled from its entry", () => {
  const { store, overlays, group, part, scope } = setup();
  setGeoJsonLayerData("mixed", mixed);
  store.addGeoJsonLayer(createGeoJsonLayer("mixed", "mixed.geojson"));
  // still downloading: nothing to draw yet
  store.addGeoJsonLayer(createGeoJsonLayer("pending", "pending.geojson"));
  overlays.updateGeoJsonLayers();

  expect(group("pending")).toBeUndefined();
  expect(group("mixed")!.children).toHaveLength(3);
  const fill = part("mixed", THREE.Mesh)!;
  const lines = part("mixed", THREE.LineSegments)!;
  const dots = part("mixed", THREE.Points)!;
  expect(fill.material.uniforms.fillColor.value.getHexString()).toBe("3388ff");
  expect(fill.material.uniforms.fillOpacity.value).toBe(0.35);
  expect(lines.material.uniforms.lineColor.value.getHexString()).toBe("88ccff");
  expect(dots.material.uniforms.useFixedColor.value).toBe(true);
  expect(dots.material.uniforms.fixedColor.value.getHexString()).toBe("3388ff");
  expect(dots.material.uniforms.opacity.value).toBe(0.35);
  expect(dots.material.uniforms.basePointSize.value).toBe(6);
  expect(dots.material.uniforms.maxPointSize.value).toBe(6);
  // the polygon outline and the line: both are stroked
  expect(lines.geometry.getAttribute("position").count).toBeGreaterThan(2);
  expect(dots.geometry.getAttribute("position").count).toBe(2);
  // above the grid: fills, then lines, then points
  expect(fill.renderOrder).toBeLessThan(lines.renderOrder);
  expect(lines.renderOrder).toBeLessThan(dots.renderOrder);
  expect(fill.renderOrder).toBeGreaterThan(10);
  // on the surface like the coastlines, so nothing shifts against them as the
  // globe turns; the shaders hide the far side instead of the depth test
  for (const object of [fill, lines, dots]) {
    expect(object.material.uniforms.projectionRadius.value).toBe(1);
    expect(object.material.depthTest).toBe(false);
  }

  store.updateGeoJsonLayerStyle("mixed", {
    fillColor: "#ff0000",
    strokeColor: "#00ff00",
    pointSize: 12,
  });
  store.updateLayerOpacity("mixed", 0.8);
  store.moveLayer("mixed", store.layerStack.length);
  overlays.updateGeoJsonLayers();
  // styling never rebuilds the geometry
  expect(part("mixed", THREE.Mesh)).toBe(fill);
  expect(fill.material.uniforms.fillColor.value.getHexString()).toBe("ff0000");
  expect(fill.material.uniforms.fillOpacity.value).toBe(0.8);
  expect(lines.material.uniforms.lineColor.value.getHexString()).toBe("00ff00");
  expect(dots.material.uniforms.fixedColor.value.getHexString()).toBe("ff0000");
  expect(dots.material.uniforms.opacity.value).toBe(0.8);
  expect(dots.material.uniforms.basePointSize.value).toBe(12);
  // below the grid the layer draws before it, in the opaque pass
  expect(dots.renderOrder).toBeLessThan(0);
  expect(fill.material.transparent).toBe(false);
  scope.stop();
});

it("colours fills and points by a property, keeping lines as they are", () => {
  const { store, overlays, part, scope } = setup();
  setGeoJsonLayerData("mixed", mixed);
  store.addGeoJsonLayer(createGeoJsonLayer("mixed", "mixed.geojson"));
  store.updateGeoJsonLayerStyle("mixed", {
    colorBy: "value",
    colormap: "turbo",
  });
  overlays.updateGeoJsonLayers();

  const fill = part("mixed", THREE.Mesh)!;
  const dots = part("mixed", THREE.Points)!;
  expect(fill.material.uniforms.useChoropleth.value).toBe(1);
  expect(fill.material.uniforms.colormap.value).toBe(availableColormaps.turbo);
  expect(fill.geometry.getAttribute("featureValue").getX(0)).toBe(1);
  // the range of all features: 1 to 5
  expect(fill.material.uniforms.scaleFactor.value).toBeCloseTo(0.25);
  expect(dots.material.uniforms.colormap.value).toBe(availableColormaps.turbo);
  expect(dots.material.uniforms.scaleFactor.value).toBeCloseTo(0.25);
  expect(dots.material.uniforms.addOffset.value).toBeCloseTo(-0.25);
  const values = dots.geometry.getAttribute("data_value");
  expect(values.getX(0)).toBe(5);
  // a point without the property keeps the fill colour
  expect(values.getX(1)).toBeNaN();

  store.updateGeoJsonLayerStyle("mixed", { rangeLow: 0, rangeHigh: 10 });
  overlays.updateGeoJsonLayers();
  expect(dots.material.uniforms.scaleFactor.value).toBeCloseTo(0.1);

  store.updateGeoJsonLayerStyle("mixed", { colorBy: undefined });
  overlays.updateGeoJsonLayers();
  expect(fill.material.uniforms.useChoropleth.value).toBe(0);
  expect(values.getX(0)).toBeNaN();
  scope.stop();
});

it("follows the projection without rebuilding", () => {
  const { store, overlays, part, projection, scope } = setup();
  setGeoJsonLayerData("mixed", mixed);
  store.addGeoJsonLayer(createGeoJsonLayer("mixed", "mixed.geojson"));
  overlays.updateGeoJsonLayers();
  const fill = part("mixed", THREE.Mesh)!;
  const dots = part("mixed", THREE.Points)!;
  const globeType = dots.material.uniforms.projectionType.value;

  for (const type of Object.values(PROJECTION_TYPES)) {
    projection.value = type;
    overlays.updateGeoJsonLayers();
    const isGlobe = type === PROJECTION_TYPES.NEARSIDE_PERSPECTIVE;
    for (const object of [fill, dots, part("mixed", THREE.LineSegments)!]) {
      const { uniforms } = object.material;
      expect(uniforms.projectionType.value === globeType).toBe(isGlobe);
      expect(uniforms.projectionRadius.value).toBe(1);
      expect(object.material.depthTest).toBe(false);
    }
  }
  expect(part("mixed", THREE.Mesh)).toBe(fill);
  scope.stop();
});

it("builds a layer when it is first shown, hides it and disposes of it", () => {
  const { store, scene, overlays, group, part, scope } = setup();
  setGeoJsonLayerData("points", points);
  store.addGeoJsonLayer(
    createGeoJsonLayer("points", "points.geojson", { visible: false })
  );
  overlays.updateGeoJsonLayers();
  expect(group("points")).toBeUndefined();

  store.toggleLayerVisibility("points");
  overlays.updateGeoJsonLayers();
  // only the kinds of geometry the collection has
  expect(group("points")!.children).toHaveLength(1);
  const dots = part("points", THREE.Points)!;
  const disposed = vi.spyOn(dots.geometry, "dispose");

  store.toggleLayerVisibility("points");
  overlays.updateGeoJsonLayers();
  expect(group("points")!.visible).toBe(false);

  store.removeLayer("points");
  overlays.updateGeoJsonLayers();
  expect(scene.children).toHaveLength(0);
  expect(disposed).toHaveBeenCalled();
  scope.stop();
});

it("marks a layer that cannot be drawn as failed and leaves it alone", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { store, overlays, group, scope } = setup();
  setGeoJsonLayerData("broken", {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [1, 2, 3, 4] as unknown as number[][][],
        },
      },
    ],
  });
  store.addGeoJsonLayer(createGeoJsonLayer("broken", "broken.geojson"));
  overlays.updateGeoJsonLayers();

  expect(group("broken")).toBeUndefined();
  // kept, with the reason and without its data, so it is not tried again
  const layer = store.layerStack.find((entry) => entry.id === "broken");
  expect(layer?.geojsonError).toEqual({
    message: expect.any(String),
    canRetry: false,
  });
  expect(getGeoJsonLayerData("broken")).toBeUndefined();
  expect(getGeoJsonLayerDrawFailure("broken")).toEqual(expect.any(String));
  overlays.updateGeoJsonLayers();
  expect(console.error).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
  scope.stop();
});

it("reports an image layer it cannot read once, and still draws the others", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  layerMocks.getTexture.mockImplementation(async (id: string) => ({
    name: `${id}.tif`,
    blob: new Blob(),
  }));
  layerMocks.createImageLayerTexture.mockImplementation(
    async (_blob: Blob, maskMode: string, name: string) => {
      if (name === "broken.tif" && maskMode !== LAND_SEA_MASK_MODES.LAND) {
        throw new Error("Unsupported CRS");
      }
      return { texture: new THREE.Texture(), bounds: GLOBAL_TEXTURE_BOUNDS };
    }
  );
  // the toasts outlive a test
  const { toasts } = useToast();
  const reports = () =>
    toasts.value.filter(({ summary }) => summary.includes("broken.tif"));
  const { store, scene, overlays, scope } = setup();
  store.addTextureLayer("fine", "fine.tif");
  store.addTextureLayer("broken", "broken.tif");

  await overlays.updateTextureLayers();
  expect(scene.getObjectByName("textureLayer:fine")).toBeDefined();
  expect(reports()).toHaveLength(1);
  expect(reports()[0].detail).toBe("Unsupported CRS");

  await overlays.updateTextureLayers();
  expect(reports()).toHaveLength(1);

  // hiding and showing the layer tries again
  const broken = store.layerStack.find((entry) => entry.id === "broken")!;
  broken.visible = false;
  await overlays.updateTextureLayers();
  broken.visible = true;
  await overlays.updateTextureLayers();
  expect(reports()).toHaveLength(2);

  // so does another mask mode
  broken.maskMode = LAND_SEA_MASK_MODES.LAND;
  await overlays.updateTextureLayers();
  expect(scene.getObjectByName("textureLayer:broken")).toBeDefined();
  scope.stop();
});

it("redraws an image layer whose mask changed while it was loading", async () => {
  layerMocks.getTexture.mockResolvedValue({ name: "a.tif", blob: new Blob() });
  const started: string[] = [];
  const disposed: string[] = [];
  let finishFirst = () => {};
  layerMocks.createImageLayerTexture.mockImplementation(
    async (_blob: Blob, maskMode: string) => {
      started.push(maskMode);
      if (started.length === 1) {
        await new Promise<void>((resolve) => (finishFirst = resolve));
      }
      const texture = new THREE.Texture();
      texture.addEventListener("dispose", () => disposed.push(maskMode));
      return { texture, bounds: GLOBAL_TEXTURE_BOUNDS };
    }
  );
  const { store, scene, overlays, scope } = setup();
  store.addTextureLayer("a", "a.tif");

  const loading = overlays.updateTextureLayers();
  await vi.waitFor(() => expect(started).toHaveLength(1));
  store.layerStack.find((entry) => entry.id === "a")!.maskMode =
    LAND_SEA_MASK_MODES.LAND;
  void overlays.updateTextureLayers();
  finishFirst();
  await loading;

  expect(started).toEqual([LAND_SEA_MASK_MODES.OFF, LAND_SEA_MASK_MODES.LAND]);
  expect(scene.children).toHaveLength(1);
  expect(disposed).toEqual([LAND_SEA_MASK_MODES.OFF]);

  scope.stop();
  expect(disposed).toEqual([LAND_SEA_MASK_MODES.OFF, LAND_SEA_MASK_MODES.LAND]);
  expect(scene.children).toHaveLength(0);
});

it("drops an image layer that finishes loading after the grid is gone", async () => {
  layerMocks.getTexture.mockResolvedValue({ name: "a.tif", blob: new Blob() });
  const texture = new THREE.Texture();
  const onDispose = vi.fn();
  texture.addEventListener("dispose", onDispose);
  let finish = () => {};
  layerMocks.createImageLayerTexture.mockImplementation(async () => {
    await new Promise<void>((resolve) => (finish = resolve));
    return { texture, bounds: GLOBAL_TEXTURE_BOUNDS };
  });
  const { store, scene, overlays, scope } = setup();
  store.addTextureLayer("a", "a.tif");

  const loading = overlays.updateTextureLayers();
  await vi.waitFor(() =>
    expect(layerMocks.createImageLayerTexture).toHaveBeenCalled()
  );
  scope.stop();
  finish();
  await loading;
  expect(scene.children).toHaveLength(0);
  expect(onDispose).toHaveBeenCalledOnce();
});
