// Reading and validating user-provided GeoJSON layers (mirrors
// textureLayerFormats.ts for image layers).

import axios from "axios";
import type { Feature, FeatureCollection, Geometry } from "geojson";

import { GEOJSON_TYPES } from "./geojsonGeometry.ts";

import { clamp } from "@/utils/math.ts";

const GEOJSON_LAYER_MIME_TYPES = {
  GEOJSON: "application/geo+json",
  JSON: "application/json",
} as const;

const GEOJSON_LAYER_FILE_EXTENSIONS = {
  GEOJSON: ".geojson",
  JSON: ".json",
} as const;

// How deep the positions of each geometry type are nested in its
// `coordinates`. A Map, so a `type` like "toString" finds nothing.
const POSITION_NESTING = new Map<unknown, number>([
  [GEOJSON_TYPES.POINT, 0],
  [GEOJSON_TYPES.MULTI_POINT, 1],
  [GEOJSON_TYPES.LINE_STRING, 1],
  [GEOJSON_TYPES.MULTI_LINE_STRING, 2],
  [GEOJSON_TYPES.POLYGON, 2],
  [GEOJSON_TYPES.MULTI_POLYGON, 3],
]);

const SUPPORTED_MIME_TYPES = Object.values(
  GEOJSON_LAYER_MIME_TYPES
) as string[];
const SUPPORTED_FILE_EXTENSIONS = Object.values(GEOJSON_LAYER_FILE_EXTENSIONS);

export const GEOJSON_LAYER_UPLOAD_ACCEPT = [
  ...SUPPORTED_MIME_TYPES,
  ...SUPPORTED_FILE_EXTENSIONS,
].join(",");

// The largest GeoJSON accepted as a layer, from a URL or a file. A layer is
// parsed, triangulated and indexed for hover as one whole collection on the
// main thread, and every pointer move walks all of its features (see
// findGeoJsonFeatureAtPoint), so a much larger file would stall the viewer.
export const MAX_GEOJSON_LAYER_BYTES = 50 * 1024 * 1024;

const DEFAULT_GEOJSON_LAYER_NAME = "GeoJSON layer";

export function isSupportedGeoJsonLayerFile(file: File) {
  const lowerName = file.name.toLowerCase();
  return (
    SUPPORTED_MIME_TYPES.includes(file.type) ||
    SUPPORTED_FILE_EXTENSIONS.some((extension) => lowerName.endsWith(extension))
  );
}

function tooLargeError(label: string) {
  const limitMb = MAX_GEOJSON_LAYER_BYTES / (1024 * 1024);
  return new Error(
    `${label} is larger than the ${limitMb} MB limit for GeoJSON layers`
  );
}

// What reprojection leaves of a pole: a latitude this far beyond +/-90 is
// taken for the pole.
const LATITUDE_TOLERANCE_DEGREES = 1e-6;

// Longitude and latitude in degrees. The latitude has to be one (a hair
// beyond a pole is moved onto it); a longitude may be any number, as data
// crossing the antimeridian is often written beyond +/-180 (everything
// downstream wraps it with a modulo).
function isPosition(value: unknown) {
  if (
    !Array.isArray(value) ||
    !Number.isFinite(value[0]) ||
    !Number.isFinite(value[1]) ||
    Math.abs(value[1]) > 90 + LATITUDE_TOLERANCE_DEGREES
  ) {
    return false;
  }
  value[1] = clamp(value[1], -90, 90);
  return true;
}

function arePositions(value: unknown, nesting: number): boolean {
  return nesting === 0
    ? isPosition(value)
    : Array.isArray(value) &&
        value.every((item) => arePositions(item, nesting - 1));
}

// why some of a feature's geometry was left out
type TGeometryIssues = { invalidCoordinates: boolean; unknownType: boolean };

/**
 * What the layer can draw of a geometry: the geometry itself, a
 * GeometryCollection reduced to its drawable members, or nothing. Nothing
 * without an issue is a feature without a location, which GeoJSON writes as
 * `null` or as empty coordinates (RFC 7946, 3.1). Everything else that is
 * left out is noted in `issues`: an unknown type, or coordinates that are
 * not positions nested as the type has them. Nothing after this checks
 * positions again, so nothing else may get past it.
 */
function drawableGeometry(
  value: unknown,
  issues: TGeometryIssues
): Geometry | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  const geometry = value as {
    type?: unknown;
    coordinates?: unknown;
    geometries?: unknown;
  };
  if (geometry.type === GEOJSON_TYPES.GEOMETRY_COLLECTION) {
    if (!Array.isArray(geometry.geometries)) {
      issues.invalidCoordinates = true;
      return undefined;
    }
    const geometries = geometry.geometries.flatMap(
      (member) => drawableGeometry(member, issues) ?? []
    );
    return geometries.length > 0
      ? { type: GEOJSON_TYPES.GEOMETRY_COLLECTION, geometries }
      : undefined;
  }
  const nesting = POSITION_NESTING.get(geometry.type);
  if (nesting === undefined) {
    issues.unknownType = true;
    return undefined;
  }
  if (
    Array.isArray(geometry.coordinates) &&
    geometry.coordinates.length === 0
  ) {
    return undefined;
  }
  if (!arePositions(geometry.coordinates, nesting)) {
    issues.invalidCoordinates = true;
    return undefined;
  }
  return geometry as Geometry;
}

function rootFeatures(root: unknown): unknown[] {
  const candidate = root as { type?: unknown; features?: unknown } | null;
  if (candidate && typeof candidate === "object") {
    if (candidate.type === GEOJSON_TYPES.FEATURE_COLLECTION) {
      if (!Array.isArray(candidate.features)) {
        throw new Error("the FeatureCollection has no features array");
      }
      return candidate.features;
    }
    if (candidate.type === GEOJSON_TYPES.FEATURE) {
      return [candidate];
    }
    if (
      candidate.type === GEOJSON_TYPES.GEOMETRY_COLLECTION ||
      POSITION_NESTING.has(candidate.type)
    ) {
      return [
        { type: GEOJSON_TYPES.FEATURE, properties: {}, geometry: candidate },
      ];
    }
  }
  throw new Error(
    "the root object must be a GeoJSON FeatureCollection, Feature or geometry"
  );
}

function reasons(issues: TGeometryIssues) {
  return [
    ...(issues.invalidCoordinates ? ["invalid coordinates"] : []),
    ...(issues.unknownType ? ["an unknown geometry type"] : []),
  ].join(" or ");
}

export type TGeoJsonLayerSource = {
  data: FeatureCollection;
  // features that were left out, for the user
  warning?: string;
};

/**
 * Parses any GeoJSON text (RFC 7946) into a FeatureCollection: a single
 * Feature or a bare geometry becomes a collection of one. Features without a
 * location are skipped. Features with coordinates that are not longitude and
 * latitude, or with an unknown geometry type, are left out and counted in
 * the warning (of a GeometryCollection only the members concerned), so a
 * mostly-good file still loads. Throws when the text is not GeoJSON or
 * nothing of it can be drawn.
 */
// eslint-disable-next-line max-lines-per-function
export function parseGeoJson(text: string): TGeoJsonLayerSource {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("the file is not valid JSON");
  }
  const candidates = rootFeatures(parsed);
  const features: Feature[] = [];
  const all: TGeometryIssues = {
    invalidCoordinates: false,
    unknownType: false,
  };
  let dropped = 0;
  let reduced = 0;
  for (const candidate of candidates) {
    const issues = { invalidCoordinates: false, unknownType: false };
    const feature = candidate as Feature | null;
    const geometry =
      feature && typeof feature === "object"
        ? drawableGeometry(feature.geometry, issues)
        : undefined;
    if (geometry) {
      feature!.geometry = geometry;
      features.push(feature!);
    }
    if (issues.invalidCoordinates || issues.unknownType) {
      all.invalidCoordinates ||= issues.invalidCoordinates;
      all.unknownType ||= issues.unknownType;
      dropped += geometry ? 0 : 1;
      reduced += geometry ? 1 : 0;
    }
  }
  if (features.length === 0) {
    if (all.invalidCoordinates) {
      throw new Error(
        "none of its features can be drawn: the coordinates are not longitude and latitude in degrees (WGS 84). Data in a projected coordinate system, with coordinates in metres, has to be converted first."
      );
    }
    throw new Error(
      all.unknownType
        ? "none of its features has a geometry type that can be drawn"
        : "it has no features with a geometry"
    );
  }
  const of = `of ${candidates.length} features`;
  const warnings = [
    ...(dropped > 0 ? [`${dropped} ${of} were not drawn`] : []),
    ...(reduced > 0 ? [`${reduced} ${of} were drawn only in part`] : []),
  ];
  return {
    data: { type: GEOJSON_TYPES.FEATURE_COLLECTION, features },
    warning:
      warnings.length > 0
        ? `${warnings.join(", ")}: they have ${reasons(all)}`
        : undefined,
  };
}

// layer display name from the URL basename (query/hash stripped)
export function geoJsonLayerNameFromUrl(url: string): string {
  const path = url.split(/[?#]/)[0].replace(/\/+$/, "");
  const base = path.split("/").pop() ?? "";
  try {
    return decodeURIComponent(base) || DEFAULT_GEOJSON_LAYER_NAME;
  } catch {
    return base || DEFAULT_GEOJSON_LAYER_NAME;
  }
}

export async function readGeoJsonLayerFile(
  file: File
): Promise<TGeoJsonLayerSource> {
  if (file.size > MAX_GEOJSON_LAYER_BYTES) {
    throw tooLargeError(`"${file.name}"`);
  }
  return parseGeoJson(await file.text());
}

export async function loadGeoJsonLayerFromUrl(
  url: string
): Promise<TGeoJsonLayerSource> {
  // Through fetch the body arrives as a stream of decoded bytes, so the
  // limit bounds what is kept in memory also when the response is
  // compressed, and the download is cancelled as soon as it is passed.
  const controller = new AbortController();
  try {
    const response = await axios.get<ReadableStream<Uint8Array>>(url, {
      adapter: "fetch",
      responseType: "stream",
      signal: controller.signal,
      // axios' fetch adapter adds "User-Agent: axios/x.y.z"; Firefox sends
      // it, which forces a CORS preflight that many data servers reject
      headers: { "User-Agent": false },
    });
    const reader = response.data.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        // fetch only says "network error" or "terminated"
        throw new Error(
          "the connection was lost during the download; check the network and try again"
        );
      }
      if (chunk.done) {
        break;
      }
      bytes += chunk.value.byteLength;
      if (bytes > MAX_GEOJSON_LAYER_BYTES) {
        throw tooLargeError("the response");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return parseGeoJson(text + decoder.decode());
  } catch (error) {
    // axios hands over the body of an error response unread, and open
    if (axios.isAxiosError(error)) {
      const body = error.response?.data as ReadableStream | undefined;
      await body?.cancel().catch(() => {});
    }
    throw error;
  } finally {
    // ends the download of a response past the limit
    controller.abort();
  }
}
