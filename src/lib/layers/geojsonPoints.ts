// Point geometry for GeoJSON layers, drawn with the GPU-projected point
// material of the irregular grid: the projection runs in the vertex shader,
// so points follow projection changes without a rebuild.

import type { FeatureCollection } from "geojson";
import * as THREE from "three";

import type { ProjectionHelper } from "../projection/projectionUtils.ts";

import { featurePoints } from "./geojsonGeometry.ts";

import { normalizeLongitude } from "@/utils/earth.ts";

export function geojson2gpuPointGeometry(
  geojson: FeatureCollection,
  helper: ProjectionHelper,
  radius = 1
) {
  const positions: number[] = [];
  const latLon: number[] = [];
  const featureIndex: number[] = [];

  for (const [index, feature] of geojson.features.entries()) {
    for (const [lon, lat] of featurePoints(feature)) {
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        continue;
      }
      const normalizedLon = normalizeLongitude(lon);
      positions.push(...helper.project(lat, normalizedLon, radius));
      latLon.push(lat, normalizedLon);
      featureIndex.push(index);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute("latLon", new THREE.Float32BufferAttribute(latLon, 2));
  // choropleth input, refilled by applyFeatureValues; NaN renders in the
  // constant fill colour
  geometry.setAttribute(
    "data_value",
    new THREE.Float32BufferAttribute(
      new Float32Array(featureIndex.length).fill(NaN),
      1
    )
  );
  geometry.userData.featureIndex = Uint32Array.from(featureIndex);
  geometry.computeBoundingSphere();
  return geometry;
}
