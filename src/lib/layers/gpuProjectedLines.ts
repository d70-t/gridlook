import * as THREE from "three";

import gpuProjectedLineFragmentShader from "@/lib/layers/glsl/gpuProjectedLine.frag.glsl";
import gpuProjectedLineVertexShader from "@/lib/layers/glsl/gpuProjectedLine.vert.glsl";
import { getProjectionTypeFromMode } from "@/lib/projection/projectionShaders.ts";
import {
  AZIMUTHAL_CLIP_ANGLE,
  type ProjectionHelper,
} from "@/lib/projection/projectionUtils.ts";
import { degToRad } from "@/utils/angles.ts";

type TGpuProjectedLineOptions = {
  color: THREE.ColorRepresentation;
  radius: number;
  zOffset: number;
};

const OVERLAY_AZIMUTHAL_CLIP_MARGIN_DEGREES = 1.0;

/**
 * The projection uniforms of the GPU-projected overlays: lines and GeoJSON
 * fills, both kept up to date by updateGpuProjectedLineMaterial.
 */
export function makeOverlayProjectionUniforms(
  options: Omit<TGpuProjectedLineOptions, "color">
) {
  return {
    projectionType: { value: 0 },
    centerLon: { value: 0.0 },
    centerLat: { value: 0.0 },
    projectionRadius: { value: options.radius },
    azimuthalClipRadius: {
      value: degToRad(
        AZIMUTHAL_CLIP_ANGLE - OVERLAY_AZIMUTHAL_CLIP_MARGIN_DEGREES
      ),
    },
    zOffset: { value: options.zOffset },
  };
}

export function makeGpuProjectedLineMaterial(
  options: TGpuProjectedLineOptions
) {
  return new THREE.ShaderMaterial({
    uniforms: {
      lineColor: { value: new THREE.Color(options.color) },
      ...makeOverlayProjectionUniforms(options),
    },
    transparent: true,
    depthWrite: false,
    // The fragment shader hides the far side; renderOrder handles surface layers.
    depthTest: false,
    vertexShader: gpuProjectedLineVertexShader,
    fragmentShader: gpuProjectedLineFragmentShader,
  });
}

export function updateGpuProjectedLineMaterial(
  material: THREE.ShaderMaterial,
  helper: ProjectionHelper,
  options: Omit<TGpuProjectedLineOptions, "color">
) {
  material.uniforms.projectionType.value = getProjectionTypeFromMode(
    helper.type
  );
  material.uniforms.centerLon.value = helper.center.lon;
  material.uniforms.centerLat.value = helper.center.lat;
  material.uniforms.projectionRadius.value = options.radius;
  material.uniforms.zOffset.value = options.zOffset;
}
