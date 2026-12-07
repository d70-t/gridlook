#include "../../projection/glsl/projectionShaderFunctions.glsl"
#include "../../shaders/glsl/isNaN.glsl"

uniform int projectionType;
uniform float centerLon;
uniform float centerLat;
uniform float projectionRadius;

attribute vec2 latLon;  // lat, lon in degrees
attribute vec2 triangleLatLonB;
attribute vec2 triangleLatLonC;

varying float vHidden;
varying vec2 vUv;
varying vec2 vProjectedXY;
varying vec3 vGlobePosition;

bool isInvalidProjection(vec3 projected) {
  return is_nan(projected.x) || is_nan(projected.y) || is_nan(projected.z);
}

vec3 project(vec2 point) {
  return projectLatLon(
    point.x,
    point.y,
    projectionType,
    centerLon,
    centerLat,
    projectionRadius
  );
}

float rotatedLon(vec2 point) {
  return rotateCoords(point.x, point.y, centerLon, centerLat).y;
}

void main() {
  vec3 projected = project(latLon);
  // ponytail: a triangle crossing the flat projection's seam is hidden whole,
  // leaving a sliver gap; projectionWrap.vert.glsl's wrap instances would
  // draw both halves instead.
  bool hidden =
    isInvalidProjection(projected) ||
    isInvalidProjection(project(triangleLatLonB)) ||
    isInvalidProjection(project(triangleLatLonC));
  if (projectionType != PROJ_GLOBE) {
    float lonA = rotatedLon(latLon);
    float lonB = rotatedLon(triangleLatLonB);
    float lonC = rotatedLon(triangleLatLonC);
    hidden = hidden ||
      max(lonA, max(lonB, lonC)) - min(lonA, min(lonB, lonC)) > 180.0;
  }

  vHidden = hidden ? 1.0 : 0.0;
  if (hidden) {
    vProjectedXY = vec2(0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vUv = uv;
  vProjectedXY = projected.xy;
  vGlobePosition = projected;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(projected, 1.0);
}
