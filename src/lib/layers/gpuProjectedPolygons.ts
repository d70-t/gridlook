import * as THREE from "three";

import gpuProjectedPolygonFragmentShader from "@/lib/layers/glsl/gpuProjectedPolygon.frag.glsl";
import gpuProjectedPolygonVertexShader from "@/lib/layers/glsl/gpuProjectedPolygon.vert.glsl";
import { makeOverlayProjectionUniforms } from "@/lib/layers/gpuProjectedLines.ts";
import {
  availableColormaps,
  type TColorMap,
} from "@/lib/shaders/colormapShaders.ts";
import { getColormapScaleOffset } from "@/lib/shaders/gridShaders.ts";

type TGpuProjectedPolygonOptions = {
  color: THREE.ColorRepresentation;
  opacity: number;
  radius: number;
  zOffset: number;
};

export type TGpuPolygonChoropleth = {
  colormap: TColorMap;
  low: number;
  high: number;
};

export function makeGpuProjectedPolygonMaterial(
  options: TGpuProjectedPolygonOptions
) {
  return new THREE.ShaderMaterial({
    uniforms: {
      fillColor: { value: new THREE.Color(options.color) },
      fillOpacity: { value: options.opacity },
      // kept up to date by updateGpuProjectedLineMaterial
      ...makeOverlayProjectionUniforms(options),
      // choropleth is off until updateGpuProjectedChoropleth enables it
      useChoropleth: { value: 0 },
      colormap: { value: 0 },
      addOffset: { value: 0.0 },
      scaleFactor: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    // Fills lie on the globe surface like lines: the fragment shader hides the
    // far side, renderOrder stacks them over the surface layers.
    depthTest: false,
    // winding flips between globe and flat projections; fills are always thin
    side: THREE.DoubleSide,
    vertexShader: gpuProjectedPolygonVertexShader,
    fragmentShader: gpuProjectedPolygonFragmentShader,
  });
}

/**
 * Toggle/update the choropleth uniforms of a GeoJSON fill or point material.
 * Uniform-only: colormap and range changes never touch geometry. The range
 * maps to the same addOffset/scaleFactor normalization the grid materials use
 * (a constant range lands on the colormap midpoint). The point material has
 * no useChoropleth switch: without a property its values are NaN, which it
 * draws in its fixed colour.
 */
export function updateGpuProjectedChoropleth(
  material: THREE.ShaderMaterial,
  choropleth: TGpuPolygonChoropleth | undefined
) {
  if (material.uniforms.useChoropleth) {
    material.uniforms.useChoropleth.value = choropleth ? 1 : 0;
  }
  if (!choropleth) {
    return;
  }
  const { addOffset, scaleFactor } = getColormapScaleOffset(
    choropleth.low,
    choropleth.high,
    false
  );
  material.uniforms.colormap.value = availableColormaps[choropleth.colormap];
  material.uniforms.addOffset.value = addOffset;
  material.uniforms.scaleFactor.value = scaleFactor;
}
