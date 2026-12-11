// The drawable parts of GeoJSON features (RFC 7946): polygons are filled and
// outlined, lines stroked, points drawn as dots. A GeometryCollection
// contributes the parts of all its members, nested collections included.

import type {
  Feature,
  FeatureCollection,
  Geometry,
  GeometryCollection,
  MultiLineString,
  Position,
} from "geojson";

// the `type` of GeoJSON objects
export const GEOJSON_TYPES = {
  FEATURE_COLLECTION: "FeatureCollection",
  FEATURE: "Feature",
  POINT: "Point",
  MULTI_POINT: "MultiPoint",
  LINE_STRING: "LineString",
  MULTI_LINE_STRING: "MultiLineString",
  POLYGON: "Polygon",
  MULTI_POLYGON: "MultiPolygon",
  GEOMETRY_COLLECTION: "GeometryCollection",
} as const;

type TSimpleGeometry = Exclude<Geometry, GeometryCollection>;

function simpleGeometries(geometry: Geometry | null): TSimpleGeometry[] {
  if (!geometry) {
    return [];
  }
  return geometry.type === GEOJSON_TYPES.GEOMETRY_COLLECTION
    ? geometry.geometries.flatMap(simpleGeometries)
    : [geometry];
}

/** The polygons of a feature, each as its rings (outer ring first). */
export function featurePolygons(feature: Feature): Position[][][] {
  return simpleGeometries(feature.geometry).flatMap((geometry) => {
    if (geometry.type === GEOJSON_TYPES.POLYGON) {
      return [geometry.coordinates];
    }
    return geometry.type === GEOJSON_TYPES.MULTI_POLYGON
      ? geometry.coordinates
      : [];
  });
}

/** The line strings of a feature. */
export function featureLines(feature: Feature): Position[][] {
  return simpleGeometries(feature.geometry).flatMap((geometry) => {
    if (geometry.type === GEOJSON_TYPES.LINE_STRING) {
      return [geometry.coordinates];
    }
    return geometry.type === GEOJSON_TYPES.MULTI_LINE_STRING
      ? geometry.coordinates
      : [];
  });
}

/** The points of a feature. */
export function featurePoints(feature: Feature): Position[] {
  return simpleGeometries(feature.geometry).flatMap((geometry) => {
    if (geometry.type === GEOJSON_TYPES.POINT) {
      return [geometry.coordinates];
    }
    return geometry.type === GEOJSON_TYPES.MULTI_POINT
      ? geometry.coordinates
      : [];
  });
}

/** Whether a collection has any polygons, lines or points to draw. */
export function geojsonGeometryKinds(geojson: FeatureCollection) {
  const kinds = { polygons: false, lines: false, points: false };
  for (const feature of geojson.features) {
    kinds.polygons ||= featurePolygons(feature).length > 0;
    kinds.lines ||= featureLines(feature).length > 0;
    kinds.points ||= featurePoints(feature).length > 0;
  }
  return kinds;
}

/**
 * Everything that is stroked, as input for the GPU line builder: per feature
 * its line strings and the rings of its polygons.
 */
export function geojsonToLines(
  geojson: FeatureCollection
): FeatureCollection<MultiLineString> {
  return {
    type: GEOJSON_TYPES.FEATURE_COLLECTION,
    features: geojson.features.map((feature) => ({
      type: GEOJSON_TYPES.FEATURE,
      properties: feature.properties,
      geometry: {
        type: GEOJSON_TYPES.MULTI_LINE_STRING,
        coordinates: [
          ...featureLines(feature),
          ...featurePolygons(feature).flat(),
        ],
      },
    })),
  };
}
