#include "./projectGridVertex.vert.glsl"

attribute float data_value;
varying float v_value;

void main() {
  v_value = data_value;
  projectGridVertex();
}
