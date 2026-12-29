#include "../../projection/glsl/projectionShaderFunctions.glsl"

uniform int projectionType;
uniform float centerLon;
uniform float centerLat;
uniform float projectionRadius;
uniform float basePointSize;
uniform float minPointSize;
uniform float maxPointSize;
// 0: every point has the same size, 1: size proportional to the local spacing
uniform float densityScaling;

attribute vec2 latLon;  // lat, lon in degrees
attribute float data_value;
attribute float relativeSpacing;  // 0 to 1, see computeRelativeSpacing

varying float v_value;

void main() {
  v_value = data_value;
  vec3 projected = projectLatLon(
    latLon.x,
    latLon.y,
    projectionType,
    centerLon,
    centerLat,
    projectionRadius
  );
  // Behind the globe's horizon: hidden here, not only by the depth test, as
  // GeoJSON points lie on the surface and are not depth tested.
  if (projectionType == PROJ_GLOBE &&
      dot(normalize(projected), cameraPosition) < projectionRadius) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec4 mvPosition = modelViewMatrix * vec4(projected, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float sizeFactor = basePointSize;
  // The scaling is left at 0 where there is no relativeSpacing.
  if (densityScaling > 0.0) {
    sizeFactor *= pow(relativeSpacing, densityScaling);
  }
  gl_PointSize = clamp(sizeFactor, minPointSize, maxPointSize);
}
