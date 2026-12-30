import { createPinia, setActivePinia } from "pinia";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";

import { DEFAULT_SNAPSHOT_OPTIONS } from "@/lib/types/GlobeTypes.ts";
import { useGlobeControlStore } from "@/store/store.ts";
import { useGridSnapshot } from "@/ui/grids/composables/useGridSnapshot.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

function setupSnapshot() {
  setActivePinia(createPinia());
  // A 2D canvas whose context draws nothing.
  const context = {
    createImageData: (width: number, height: number) => ({
      data: new Uint8ClampedArray(4 * width * height),
    }),
    measureText: () => ({ width: 0 }),
    drawImage: vi.fn(),
    fillRect: () => {},
    fillText: vi.fn(),
    putImageData: () => {},
  };
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => context, toBlob: () => {} }),
  });
  const targets: (THREE.WebGLRenderTarget | null)[] = [];
  const renderer = {
    capabilities: { maxTextureSize: 64 },
    getClearColor: (target: THREE.Color) => target,
    getClearAlpha: () => 1,
    setClearColor: () => {},
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) =>
      targets.push(target),
    render: () => {},
    readRenderTargetPixels: () => {},
  } as unknown as THREE.WebGLRenderer;
  const camera = new THREE.PerspectiveCamera(90, 2);
  camera.position.z = 3;
  const { makeSnapshot } = useGridSnapshot({
    canvas: ref({ width: 48, height: 24 } as HTMLCanvasElement),
    getRenderer: () => renderer,
    getScene: () => new THREE.Scene(),
    getCamera: () => camera,
    getBaseSurface: () => new THREE.Mesh(new THREE.SphereGeometry()),
    render: () => true,
  });
  return { makeSnapshot, context, targets };
}

it("renders with the backdrop stencil and crops to the globe on a wide canvas", () => {
  const { makeSnapshot, context, targets } = setupSnapshot();
  makeSnapshot({
    ...DEFAULT_SNAPSHOT_OPTIONS,
    showColormap: false,
    showDatasetInfo: false,
  });
  expect(targets[0]?.stencilBuffer).toBe(true);
  // The projected radius is 4.24 pixels, rounded outwards on each side.
  expect(context.drawImage.mock.calls.at(-1)?.slice(1, 5)).toEqual([
    19, 7, 10, 10,
  ]);
});

it("labels the displayed timestep while the next one is loading", () => {
  const { makeSnapshot, context } = setupSnapshot();
  const store = useGlobeControlStore();
  const units = "hours since 2000-01-01";
  store.varinfo = {
    attrs: {},
    bounds: {},
    dimRanges: [
      { name: "time_counter", startPos: 0, minBound: 0, maxBound: 2 },
    ],
    dimInfo: [{ values: [0, 6, 12], attrs: { units }, units }],
  };
  store.dimSlidersDisplay = [1];
  store.dimSlidersValues = [2];
  store.startLoading();
  makeSnapshot({
    ...DEFAULT_SNAPSHOT_OPTIONS,
    showColormap: false,
    showDatasetInfo: true,
  });
  expect(context.fillText.mock.calls.map(([text]) => text)).toContain(
    "time_counter: 2000-01-01 06:00"
  );
});
