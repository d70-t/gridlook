#include "../../projection/glsl/projectionConstants.glsl"

uniform sampler2D imageTexture;
uniform float opacity;
uniform int projectionType;
uniform float azimuthalClipRadius;
uniform float projectionRadius;

varying float vHidden;
varying vec2 vUv;
varying vec2 vProjectedXY;
varying vec3 vGlobePosition;

void main() {
  if (vHidden > 0.5) {
    discard;
  }

  // A surface point faces the camera only on this side of the tangent horizon.
  if (projectionType == PROJ_GLOBE &&
      dot(normalize(vGlobePosition), cameraPosition) < projectionRadius) {
    discard;
  }

  if (
    (projectionType == PROJ_AZIMUTHAL_EQUIDISTANT || projectionType == PROJ_AZIMUTHAL_HYBRID) &&
    length(vProjectedXY) > azimuthalClipRadius
  ) {
    discard;
  }

  vec4 texColor = texture2D(imageTexture, vUv);
  if (texColor.a < 0.01) {
    discard;
  }
  gl_FragColor = vec4(texColor.rgb, texColor.a * opacity);
  // Encode explicitly; see the color space note in AGENTS.md.
  gl_FragColor = sRGBTransferOETF(gl_FragColor);
}
