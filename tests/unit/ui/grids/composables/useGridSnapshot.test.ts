import { createPinia, setActivePinia } from "pinia";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";

import { DEFAULT_SNAPSHOT_OPTIONS } from "@/lib/types/GlobeTypes.ts";
import { useGridSnapshot } from "@/ui/grids/composables/useGridSnapshot.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("renders with the backdrop stencil and crops to the globe on a wide canvas", () => {
  setActivePinia(createPinia());
  // A 2D canvas whose context draws nothing.
  const context = {
    createImageData: (width: number, height: number) => ({
      data: new Uint8ClampedArray(4 * width * height),
    }),
    measureText: () => ({ width: 0 }),
    drawImage: vi.fn(),
    fillRect: () => {},
    fillText: () => {},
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
