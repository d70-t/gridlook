// Generic equirectangular texture layer rendering.
// Renders an equirectangular texture either onto the globe (GPU-projected
// sphere) or onto flat projections (quad with inverse-projection shader).
// Used by user-uploaded texture layers; the basemap reuses its land cutout.

import loadEPSG from "@developmentseed/epsg/all";
import epsgDatabaseUrl from "@developmentseed/epsg/all.csv.gz?url";
import * as d3 from "d3-geo";
import { fromBlob, type TypedArrayWithDimensions } from "geotiff";
import * as THREE from "three";

import {
  buildReprojectionMesh,
  createCrsTransform,
  GeoTiffModelType,
  getProjectedEpsgCode,
  type TGeoTiffModelType,
  type TReprojectionMesh,
} from "./geotiffReprojection.ts";
import flatInverseFragmentShader from "./glsl/flatInverse.frag.glsl";
import flatInverseVertexShader from "./glsl/flatInverse.vert.glsl";
import gpuProjectedImageFragmentShader from "./glsl/gpuProjectedImage.frag.glsl";
import gpuProjectedImageVertexShader from "./glsl/gpuProjectedImage.vert.glsl";
import reprojectedImageFragmentShader from "./glsl/reprojectedImage.frag.glsl";
import reprojectedImageVertexShader from "./glsl/reprojectedImage.vert.glsl";
import { ResourceCache } from "./ResourceCache.ts";
import { isGeoTiffLayerSource } from "./textureLayerFormats.ts";

import { getProjectionTypeFromMode } from "@/lib/projection/projectionShaders.ts";
import {
  AZIMUTHAL_CLIP_ANGLE,
  type ProjectionHelper,
} from "@/lib/projection/projectionUtils.ts";

export const LAND_SEA_MASK_MODES = {
  OFF: "off",
  SEA: "sea",
  LAND: "land",
} as const;

export type TLandSeaMaskMode =
  (typeof LAND_SEA_MASK_MODES)[keyof typeof LAND_SEA_MASK_MODES];

export type TGeoBounds = {
  west: number;
  south: number;
  east: number;
  north: number;
};

export type TImageLayerTexture = {
  texture: THREE.Texture;
  bounds: TGeoBounds;
  /** Set for projected GeoTIFFs, which are draped through this mesh. */
  mesh?: TReprojectionMesh;
};

export const TextureLayerSampling = {
  SMOOTH: "smooth",
  PIXELATED: "pixelated",
} as const;

export type TTextureLayerSampling =
  (typeof TextureLayerSampling)[keyof typeof TextureLayerSampling];

// Surface overlays use the data radius; renderOrder controls their stacking.
const GLOBE_LAYER_RADIUS = 1;
const GRID_RESOLUTION = { latSegments: 180, lonSegments: 360 };
export const GLOBAL_TEXTURE_BOUNDS: TGeoBounds = {
  west: -180,
  south: -90,
  east: 180,
  north: 90,
};
const GeoTiffAngularUnit = {
  DEGREE: 9102,
} as const;
type TGeoTiffAngularUnit =
  (typeof GeoTiffAngularUnit)[keyof typeof GeoTiffAngularUnit];
const COORDINATE_EPSILON = 1e-6;
const UNSUPPORTED_GEOTIFF_CRS_MESSAGE =
  "Only GeoTIFF layers with an EPSG coordinate reference system are supported. Reproject the GeoTIFF to EPSG:4326 before uploading.";

type TGeoTiffImage = {
  getBitsPerSample(sampleIndex?: number): number;
  getBoundingBox(): number[];
  getGeoKeys(): Partial<Record<string, unknown>> | null;
  getHeight(): number;
  getOrigin(): number[];
  getResolution(): number[];
  getSamplesPerPixel(): number;
  getWidth(): number;
  readRGB(options: {
    enableAlpha: boolean;
    interleave: true;
  }): Promise<TypedArrayWithDimensions>;
};

// =============================================================================
// Canvas helpers
// =============================================================================

export function createLayerCanvas(width = 8192, height = 4096) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, width, height);
  return { canvas, ctx, width, height };
}

export function getLongitudeSpan(bounds: TGeoBounds): number {
  const span = bounds.east - bounds.west;
  return span > 0 ? span : span + 360;
}

function hasGlobalLongitudeBounds(bounds: TGeoBounds) {
  return Math.abs(getLongitudeSpan(bounds) - 360) < COORDINATE_EPSILON;
}

function isGlobalTextureBounds(bounds: TGeoBounds) {
  return (
    hasGlobalLongitudeBounds(bounds) &&
    bounds.south <= -90 + COORDINATE_EPSILON &&
    bounds.north >= 90 - COORDINATE_EPSILON
  );
}

export function configureEquirectangularTexture(
  texture: THREE.Texture,
  bounds: TGeoBounds = GLOBAL_TEXTURE_BOUNDS,
  sampling: TTextureLayerSampling = TextureLayerSampling.SMOOTH
) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = isGlobalTextureBounds(bounds)
    ? THREE.RepeatWrapping
    : THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = sampling === TextureLayerSampling.PIXELATED ? 1 : 16;
  texture.generateMipmaps = false;
  texture.minFilter =
    sampling === TextureLayerSampling.PIXELATED
      ? THREE.NearestFilter
      : THREE.LinearFilter;
  texture.magFilter =
    sampling === TextureLayerSampling.PIXELATED
      ? THREE.NearestFilter
      : THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function copyAntimeridianEdge(
  ctx: CanvasRenderingContext2D,
  width: number
) {
  const edge = ctx.getImageData(0, 0, 1, ctx.canvas.height);
  ctx.putImageData(edge, width - 1, 0);
}

export function createEquirectangularPath(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bounds: TGeoBounds = GLOBAL_TEXTURE_BOUNDS
): d3.GeoPath {
  const scale = width / THREE.MathUtils.degToRad(getLongitudeSpan(bounds));
  const wrapsLongitude = hasGlobalLongitudeBounds(bounds);
  const projection = d3
    .geoEquirectangular()
    .translate([
      wrapsLongitude
        ? width / 2
        : -THREE.MathUtils.degToRad(bounds.west) * scale,
      THREE.MathUtils.degToRad(bounds.north) * scale,
    ])
    .scale(scale)
    .clipExtent([
      [0, 0],
      [width, height],
    ]);
  if (wrapsLongitude) {
    projection.rotate([-(bounds.west + 180), 0]);
  }
  return d3.geoPath(projection, ctx);
}

function getEquirectangularPathHeight(
  width: number,
  bounds: TGeoBounds
): number {
  const lonSpan = getLongitudeSpan(bounds);
  const latSpan = bounds.north - bounds.south;
  return width * (latSpan / lonSpan);
}

/**
 * Cut the current canvas content to land (`"land"`) or sea (`"sea"`) using
 * the natural-earth land polygons. `"off"`/`"globe"` leave it untouched.
 */
export async function applyLandSeaCutout(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: TLandSeaMaskMode,
  bounds: TGeoBounds = GLOBAL_TEXTURE_BOUNDS
): Promise<void> {
  if (mode !== LAND_SEA_MASK_MODES.LAND && mode !== LAND_SEA_MASK_MODES.SEA) {
    return;
  }
  const land = await ResourceCache.loadLandGeoJSON();
  const pathHeight = getEquirectangularPathHeight(width, bounds);
  const path = createEquirectangularPath(ctx, width, pathHeight, bounds);
  ctx.save();
  ctx.scale(1, height / pathHeight);
  ctx.beginPath();
  path(land);
  ctx.globalCompositeOperation =
    mode === LAND_SEA_MASK_MODES.LAND ? "destination-in" : "destination-out";
  ctx.fill();
  ctx.restore();
}

function getGeoKeyNumber(
  image: TGeoTiffImage,
  key: string
): number | undefined {
  const value = image.getGeoKeys()?.[key];
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : undefined;
}

function isGeographicGeoTiff(image: TGeoTiffImage): boolean {
  const modelType = getGeoKeyNumber(image, "GTModelTypeGeoKey");
  if (modelType !== undefined) {
    return (
      modelType === (GeoTiffModelType.GEOGRAPHIC satisfies TGeoTiffModelType)
    );
  }
  return (
    getGeoKeyNumber(image, "GeographicTypeGeoKey") !== undefined &&
    getGeoKeyNumber(image, "ProjectedCSTypeGeoKey") === undefined
  );
}

function hasDegreeAngularUnits(image: TGeoTiffImage): boolean {
  const angularUnit = getGeoKeyNumber(image, "GeogAngularUnitsGeoKey");
  return (
    angularUnit === undefined ||
    angularUnit === (GeoTiffAngularUnit.DEGREE satisfies TGeoTiffAngularUnit)
  );
}

function clampLatitude(latitude: number) {
  if (latitude < -90 && latitude >= -90 - COORDINATE_EPSILON) {
    return -90;
  }
  if (latitude > 90 && latitude <= 90 + COORDINATE_EPSILON) {
    return 90;
  }
  return latitude;
}

export function normalizeGeoTiffBounds(boundingBox: number[]): TGeoBounds {
  const [west, southValue, east, northValue] = boundingBox;
  const south = clampLatitude(Math.min(southValue, northValue));
  const north = clampLatitude(Math.max(southValue, northValue));
  const bounds = { west, south, east, north };
  const lonSpan = getLongitudeSpan(bounds);
  if (
    ![bounds.west, bounds.south, bounds.east, bounds.north].every(
      Number.isFinite
    ) ||
    south < -90 ||
    north > 90 ||
    north <= south ||
    lonSpan <= 0 ||
    lonSpan > 360 + COORDINATE_EPSILON
  ) {
    throw new Error(
      "GeoTIFF layers must use longitude/latitude bounds in degrees."
    );
  }
  return bounds;
}

/** Lon/lat mesh for a projected GeoTIFF; `undefined` for lon/lat rasters. */
async function getGeoTiffReprojectionMesh(
  image: TGeoTiffImage
): Promise<TReprojectionMesh | undefined> {
  if (isGeographicGeoTiff(image) && hasDegreeAngularUnits(image)) {
    return undefined;
  }
  const epsg = getProjectedEpsgCode(image.getGeoKeys());
  const wkt =
    epsg === undefined
      ? undefined
      : (await loadEPSG(epsgDatabaseUrl)).get(epsg);
  if (!wkt) {
    throw new Error(UNSUPPORTED_GEOTIFF_CRS_MESSAGE);
  }
  const [originX, originY] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  return buildReprojectionMesh(
    {
      width: image.getWidth(),
      height: image.getHeight(),
      origin: [originX, originY],
      resolution: [resolutionX, resolutionY],
    },
    createCrsTransform(wkt)
  );
}

function getColorChannelMax(
  image: TGeoTiffImage,
  data: TypedArrayWithDimensions,
  channel: number
) {
  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) {
    return 255;
  }
  if (data instanceof Float32Array || data instanceof Float64Array) {
    return 1;
  }
  const sampleIndex = Math.min(channel, image.getSamplesPerPixel() - 1);
  return 2 ** image.getBitsPerSample(sampleIndex) - 1;
}

function toColorByte(value: number, max: number) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(255, Math.round((value / max) * 255)));
}

function putRgbRasterOnCanvas(
  image: TGeoTiffImage,
  ctx: CanvasRenderingContext2D,
  raster: TypedArrayWithDimensions
) {
  const pixelCount = raster.width * raster.height;
  const channelCount = raster.length / pixelCount;
  if (channelCount < 3) {
    throw new Error("GeoTIFF layer could not be decoded as RGB.");
  }
  const channelMax = [
    getColorChannelMax(image, raster, 0),
    getColorChannelMax(image, raster, 1),
    getColorChannelMax(image, raster, 2),
    getColorChannelMax(image, raster, 3),
  ];
  const imageData = ctx.createImageData(raster.width, raster.height);
  for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex++) {
    const sourceIndex = pixelIndex * channelCount;
    const targetIndex = pixelIndex * 4;
    imageData.data[targetIndex] = toColorByte(
      raster[sourceIndex],
      channelMax[0]
    );
    imageData.data[targetIndex + 1] = toColorByte(
      raster[sourceIndex + 1],
      channelMax[1]
    );
    imageData.data[targetIndex + 2] = toColorByte(
      raster[sourceIndex + 2],
      channelMax[2]
    );
    imageData.data[targetIndex + 3] =
      channelCount >= 4
        ? toColorByte(raster[sourceIndex + 3], channelMax[3])
        : 255;
  }
  ctx.putImageData(imageData, 0, 0);
}

async function createGeoTiffLayerTexture(
  blob: Blob,
  maskMode: TLandSeaMaskMode
): Promise<TImageLayerTexture> {
  const tiff = await fromBlob(blob);
  const image = (await tiff.getImage()) as TGeoTiffImage;
  const mesh = await getGeoTiffReprojectionMesh(image);
  // The reprojection shader samples by vertex UV, so the bounds are unused.
  const bounds = mesh
    ? GLOBAL_TEXTURE_BOUNDS
    : normalizeGeoTiffBounds(image.getBoundingBox());
  const raster = await image.readRGB({ interleave: true, enableAlpha: true });
  const { canvas, ctx, width, height } = createLayerCanvas(
    image.getWidth(),
    image.getHeight()
  );
  putRgbRasterOnCanvas(image, ctx, raster);
  // ponytail: the land/sea cutout draws in lon/lat image space; a projected
  // raster would need the land polygons drawn through its CRS, so it is skipped.
  await applyLandSeaCutout(
    ctx,
    width,
    height,
    mesh ? LAND_SEA_MASK_MODES.OFF : maskMode,
    bounds
  );
  return {
    texture: configureEquirectangularTexture(
      new THREE.CanvasTexture(canvas),
      bounds,
      TextureLayerSampling.PIXELATED
    ),
    bounds,
    mesh,
  };
}

/**
 * Build a layer texture from an image blob, optionally cut out to land or sea.
 * PNG alpha is preserved. GeoTIFFs keep their native raster size and bounds.
 */
export async function createImageLayerTexture(
  blob: Blob,
  maskMode: TLandSeaMaskMode,
  name?: string
): Promise<TImageLayerTexture> {
  if (isGeoTiffLayerSource(blob, name)) {
    return createGeoTiffLayerTexture(blob, maskMode);
  }
  const image = await createImageBitmap(blob);
  const { canvas, ctx, width, height } = createLayerCanvas(
    image.width,
    image.height
  );
  ctx.drawImage(image, 0, 0, width, height);
  image.close();
  await applyLandSeaCutout(ctx, width, height, maskMode);
  return {
    texture: configureEquirectangularTexture(new THREE.CanvasTexture(canvas)),
    bounds: GLOBAL_TEXTURE_BOUNDS,
  };
}

// =============================================================================
// Mesh creation
// =============================================================================

/**
 * Quad covering the flat projection's coordinate space; the fragment shader
 * clips to the actual projection boundary via inverse projection.
 */
function createFlatQuadGeometry(): THREE.BufferGeometry {
  const extent = 4.0;
  const vertices = new Float32Array(
    [
      [-extent, -extent],
      [extent, -extent],
      [extent, extent],
      [-extent, extent],
    ].flatMap(([x, y]) => [x, y, 0])
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

/**
 * Sphere geometry with wrapped indices and no duplicated antimeridian vertex
 * column; the fragment shader derives UVs from the sphere position.
 */
function createGlobeGeometry(): THREE.BufferGeometry {
  const { latSegments, lonSegments } = GRID_RESOLUTION;
  const vertices: number[] = [];
  const indices: number[] = [];

  for (let latIdx = 0; latIdx <= latSegments; latIdx++) {
    const latRad = THREE.MathUtils.degToRad(90 - (latIdx / latSegments) * 180);
    const cosLat = Math.cos(latRad);
    const sinLat = Math.sin(latRad);
    for (let lonIdx = 0; lonIdx < lonSegments; lonIdx++) {
      const lonRad = THREE.MathUtils.degToRad(
        (lonIdx / lonSegments) * 360 - 180
      );
      vertices.push(
        cosLat * Math.cos(lonRad),
        cosLat * Math.sin(lonRad),
        sinLat
      );
    }
  }

  for (let latIdx = 0; latIdx < latSegments; latIdx++) {
    for (let lonIdx = 0; lonIdx < lonSegments; lonIdx++) {
      const nextLonIdx = (lonIdx + 1) % lonSegments;
      const a = latIdx * lonSegments + lonIdx;
      const b = (latIdx + 1) * lonSegments + lonIdx;
      const c = latIdx * lonSegments + nextLonIdx;
      const d = (latIdx + 1) * lonSegments + nextLonIdx;
      indices.push(a, b, c, c, b, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3)
  );
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Non-indexed lon/lat triangles with image UVs; every vertex also carries the
 * other two corners so the vertex shader can hide triangles across a seam.
 */
function createReprojectedGeometry(
  mesh: TReprojectionMesh
): THREE.BufferGeometry {
  const { latLon, uv, triangles } = mesh;
  const vertexCount = triangles.length;
  const latLonA = new Float32Array(vertexCount * 2);
  const latLonB = new Float32Array(vertexCount * 2);
  const latLonC = new Float32Array(vertexCount * 2);
  const uvs = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i++) {
    const triangleStart = i - (i % 3);
    const a = triangles[i];
    const b = triangles[triangleStart + ((i + 1) % 3)];
    const c = triangles[triangleStart + ((i + 2) % 3)];
    latLonA.set(latLon.subarray(a * 2, a * 2 + 2), i * 2);
    latLonB.set(latLon.subarray(b * 2, b * 2 + 2), i * 2);
    latLonC.set(latLon.subarray(c * 2, c * 2 + 2), i * 2);
    uvs.set(uv.subarray(a * 2, a * 2 + 2), i * 2);
  }
  const geometry = new THREE.BufferGeometry();
  // Positions are computed in the vertex shader; THREE only needs the count.
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(new Float32Array(vertexCount * 3), 3)
  );
  geometry.setAttribute("latLon", new THREE.Float32BufferAttribute(latLonA, 2));
  geometry.setAttribute(
    "triangleLatLonB",
    new THREE.Float32BufferAttribute(latLonB, 2)
  );
  geometry.setAttribute(
    "triangleLatLonC",
    new THREE.Float32BufferAttribute(latLonC, 2)
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return geometry;
}

function createReprojectedMaterial(
  texture: THREE.Texture,
  projectionHelper: ProjectionHelper
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      imageTexture: { value: texture },
      opacity: { value: 1.0 },
      projectionType: {
        value: getProjectionTypeFromMode(projectionHelper.type),
      },
      centerLon: { value: projectionHelper.center.lon },
      centerLat: { value: projectionHelper.center.lat },
      projectionRadius: { value: GLOBE_LAYER_RADIUS },
      azimuthalClipRadius: {
        value: THREE.MathUtils.degToRad(AZIMUTHAL_CLIP_ANGLE),
      },
    },
    vertexShader: reprojectedImageVertexShader,
    fragmentShader: reprojectedImageFragmentShader,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
  });
}

function createGlobeImageMaterial(
  texture: THREE.Texture,
  textureBounds: THREE.Vector4
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      imageTexture: { value: texture },
      textureBounds: { value: textureBounds },
      projectionRadius: { value: GLOBE_LAYER_RADIUS },
      opacity: { value: 1.0 },
    },
    vertexShader: gpuProjectedImageVertexShader,
    fragmentShader: gpuProjectedImageFragmentShader,
    side: THREE.FrontSide,
    depthWrite: false,
    depthTest: false,
  });
}

function toLayerMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.ShaderMaterial,
  name: string
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  return mesh;
}

function createTextureBoundsVector(bounds: TGeoBounds) {
  return new THREE.Vector4(
    bounds.west,
    bounds.south,
    bounds.east,
    bounds.north
  );
}

/**
 * Create a mesh rendering an equirectangular texture under the current
 * projection. Globe: GPU-projected sphere. Flat: inverse-projection quad.
 * A projected GeoTIFF instead passes its `reprojectionMesh`, whose lon/lat
 * vertices are projected on the GPU for both globe and flat projections.
 * Stack position (renderOrder/blending) is applied separately via
 * `applyLayerStackPosition`.
 */
export function createEquirectLayerMesh(
  texture: THREE.Texture,
  projectionHelper: ProjectionHelper,
  name: string,
  bounds: TGeoBounds = GLOBAL_TEXTURE_BOUNDS,
  reprojectionMesh?: TReprojectionMesh
): THREE.Mesh {
  if (reprojectionMesh) {
    return toLayerMesh(
      createReprojectedGeometry(reprojectionMesh),
      createReprojectedMaterial(texture, projectionHelper),
      name
    );
  }
  let geometry: THREE.BufferGeometry;
  let material: THREE.ShaderMaterial;
  const textureBounds = createTextureBoundsVector(bounds);

  if (projectionHelper.isFlat) {
    geometry = createFlatQuadGeometry();
    material = new THREE.ShaderMaterial({
      uniforms: {
        imageTexture: { value: texture },
        textureBounds: { value: textureBounds },
        opacity: { value: 1.0 },
        projectionType: {
          value: getProjectionTypeFromMode(projectionHelper.type),
        },
        centerLon: { value: projectionHelper.center.lon },
        centerLat: { value: projectionHelper.center.lat },
      },
      vertexShader: flatInverseVertexShader,
      fragmentShader: flatInverseFragmentShader,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: false,
    });
  } else {
    geometry = createGlobeGeometry();
    material = createGlobeImageMaterial(texture, textureBounds);
  }
  return toLayerMesh(geometry, material, name);
}

/**
 * Position a layer mesh in the render stack.
 * Layers above the grid (renderOrder > 0) use the transparent pass so they
 * paint over the (opaque) data grid. Layers below the grid must stay in the
 * opaque pass (drawn before the grid) but keep alpha blending so PNG
 * transparency is respected.
 */
export function applyLayerStackPosition(
  mesh: THREE.Mesh | THREE.Points,
  renderOrder: number,
  opacity = 1.0
): void {
  const material = mesh.material as THREE.ShaderMaterial;
  mesh.renderOrder = renderOrder;
  if (material.uniforms?.opacity) {
    material.uniforms.opacity.value = opacity;
  }
  if (renderOrder > 0) {
    material.transparent = true;
    material.blending = THREE.NormalBlending;
  } else {
    material.transparent = false;
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    material.blendEquation = THREE.AddEquation;
  }
  material.needsUpdate = true;
}

/**
 * Update projection uniforms on an existing layer mesh (fast path for
 * projection center changes; no geometry rebuild).
 */
export function updateEquirectLayerProjection(
  mesh: THREE.Object3D | undefined,
  projectionHelper: ProjectionHelper
): void {
  if (!mesh || !(mesh instanceof THREE.Mesh)) {
    return;
  }
  const material = mesh.material as THREE.ShaderMaterial;
  if (!material.uniforms) {
    return;
  }
  if (material.uniforms.projectionType) {
    material.uniforms.projectionType.value = getProjectionTypeFromMode(
      projectionHelper.type
    );
  }
  if (material.uniforms.centerLon) {
    material.uniforms.centerLon.value = projectionHelper.center.lon;
  }
  if (material.uniforms.centerLat) {
    material.uniforms.centerLat.value = projectionHelper.center.lat;
  }
  material.needsUpdate = true;
}
