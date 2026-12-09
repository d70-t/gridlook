#include "../../projection/glsl/projectionShaderFunctions.glsl"
#include "../../shaders/glsl/isNaN.glsl"

uniform int projectionType;
uniform float centerLon;
uniform float centerLat;
uniform float projectionRadius;
uniform float zOffset;

attribute vec2 latLon;
attribute vec2 triLatLonB;
attribute vec2 triLatLonC;
attribute float featureValue;
// per instance: 0 draws the triangle, 1 its copy at the other edge of the map
attribute float seamCopy;

varying float vHidden;
varying vec2 vProjectedXY;
varying vec3 vGlobePosition;
varying float vFeatureValue;
// longitude from the map's center, for the cut at the map's edge; 0 where the
// map has no such edge
varying float vSeamLon;

// The latitude a pole is taken to have on a flat map. At exactly +/-90 the
// cosine of the latitude comes out of 32-bit arithmetic as a tiny number of
// either sign, which turns the corner's longitude by half a turn; this far
// inside (11 m) it is positive.
const float POLE_LATITUDE = 89.9999;

// (lat, lon) of a corner as seen from the map's center.
vec2 rotateCorner(vec2 corner) {
  return rotateCoords(
    clamp(corner.x, -POLE_LATITUDE, POLE_LATITUDE),
    corner.y,
    centerLon,
    centerLat
  );
}

// Slack of the azimuthal span test, in radians of projected distance. Matches
// the constant cutoff the line builder applies to its <= 2 degree segments.
const float AZIMUTHAL_SPAN_SLACK = 1.0;

bool isInvalidProjection(vec3 projected) {
  return is_nan(projected.x) || is_nan(projected.y) || is_nan(projected.z);
}

// Great-circle separation of two lat/lon corners, in radians.
float angularSeparation(vec2 a, vec2 b) {
  float latA = a.x * DEG_TO_RAD;
  float latB = b.x * DEG_TO_RAD;
  float deltaLon = (a.y - b.y) * DEG_TO_RAD;
  float cosSeparation =
    sin(latA) * sin(latB) + cos(latA) * cos(latB) * cos(deltaLon);
  return acos(clamp(cosSeparation, -1.0, 1.0));
}

void hide() {
  vHidden = 1.0;
  vProjectedXY = vec2(0.0);
  vSeamLon = 0.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}

void main() {
  vFeatureValue = featureValue;
  vGlobePosition = vec3(0.0);
  vHidden = 0.0;
  vSeamLon = 0.0;
  bool isCopy = seamCopy > 0.5;

  vec3 projected;
  if (projectionType == PROJ_GLOBE) {
    if (isCopy) {
      hide();
      return;
    }
    projected = projectGlobe(latLon.x, latLon.y, projectionRadius);
    vGlobePosition = projected;
  } else {
    // All three corners are known at every vertex, so whatever is decided
    // here is decided alike for the whole triangle.
    vec2 rotated = rotateCorner(latLon);
    vec2 rotatedB = rotateCorner(triLatLonB);
    vec2 rotatedC = rotateCorner(triLatLonC);
    bool isAzimuthal =
      projectionType == PROJ_AZIMUTHAL_EQUIDISTANT ||
      projectionType == PROJ_AZIMUTHAL_HYBRID;
    // The other flat maps are cut open along the meridian opposite their
    // center. A triangle across that seam has corners at both edges of the
    // map: more than half a turn apart, where a triangle not across it spans
    // 2 degrees. It is drawn twice, with all its corners moved to the east
    // edge and, as the copy, to the west edge, each running over the edge of
    // the map; the fragment shader cuts both off there, so they meet. A
    // corner on the seam itself may come out at either edge, which only
    // moves it between the two.
    // ponytail: a triangle around a point the map shows as a line (the poles
    // of a map centered off the equator) also has corners more than half a
    // turn apart, and is drawn as a seam triangle instead of along that
    // whole line. That is wrong within 2 degrees of such a point; cutting
    // those triangles at the point on the CPU, per map center, is the
    // upgrade.
    bool crossesSeam =
      !isAzimuthal &&
      max(rotated.y, max(rotatedB.y, rotatedC.y)) -
        min(rotated.y, min(rotatedB.y, rotatedC.y)) >
        180.0;
    if (isCopy && !crossesSeam) {
      hide();
      return;
    }
    if (crossesSeam) {
      float copyShift = isCopy ? -360.0 : 0.0;
      rotated.y += (rotated.y < 0.0 ? 360.0 : 0.0) + copyShift;
      rotatedB.y += (rotatedB.y < 0.0 ? 360.0 : 0.0) + copyShift;
      rotatedC.y += (rotatedC.y < 0.0 ? 360.0 : 0.0) + copyShift;
    }
    if (!isAzimuthal) {
      vSeamLon = rotated.y;
    }

    projected = projectRotatedLatLon(rotated, projectionType, projectionRadius);
    vec3 projectedB = projectRotatedLatLon(
      rotatedB,
      projectionType,
      projectionRadius
    );
    vec3 projectedC = projectRotatedLatLon(
      rotatedC,
      projectionType,
      projectionRadius
    );
    bool hideTriangle =
      isInvalidProjection(projected) ||
      isInvalidProjection(projectedB) ||
      isInvalidProjection(projectedC);

    // For azimuthal projections, hide triangles whose projected corners are
    // much further apart than the corners themselves are on the sphere:
    // wraparound near the antipode (nearby corners projecting to opposite
    // rims) produces a span >> separation.
    if (!hideTriangle && isAzimuthal) {
      float maxSpan = max(
        distance(projected.xy, projectedB.xy),
        max(
          distance(projected.xy, projectedC.xy),
          distance(projectedB.xy, projectedC.xy)
        )
      );
      float maxSeparation = max(
        angularSeparation(latLon, triLatLonB),
        max(
          angularSeparation(latLon, triLatLonC),
          angularSeparation(triLatLonB, triLatLonC)
        )
      );
      hideTriangle =
        maxSpan > (maxSeparation + AZIMUTHAL_SPAN_SLACK) * projectionRadius;
    }
    if (hideTriangle) {
      hide();
      return;
    }
  }

  vProjectedXY = projected.xy;
  projected.z += zOffset;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(projected, 1.0);
}
