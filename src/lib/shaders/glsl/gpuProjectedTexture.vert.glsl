#include "./projectGridVertex.vert.glsl"

varying vec2 vUv;

void main() {
  vUv = uv;
  projectGridVertex();
}
