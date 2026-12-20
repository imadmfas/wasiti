export const STAMP_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;   // unit quad corner, -1..1
layout(location = 1) in vec2 i_pos;      // dab centre, document px
layout(location = 2) in float i_size;    // minor diameter, document px
layout(location = 3) in float i_angle;   // major-axis rotation
layout(location = 4) in float i_aspect;  // major / minor
layout(location = 5) in float i_alpha;   // dab flow
uniform vec2 u_docSize;
out vec2 v_uv;
out float v_alpha;
out float v_aa;
void main() {
  // Dabs thinner than one pixel are drawn one pixel wide and faded instead,
  // so hairlines stay continuous rather than breaking into dots.
  float size = max(i_size, 1.0);
  float coverage = min(i_size, 1.0);
  vec2 radius = vec2(size * i_aspect, size) * 0.5 + 0.5;
  vec2 local = a_corner * radius;
  float c = cos(i_angle);
  float s = sin(i_angle);
  vec2 pos = i_pos + vec2(c * local.x - s * local.y, s * local.x + c * local.y);
  gl_Position = vec4(pos / u_docSize * 2.0 - 1.0, 0.0, 1.0);
  // Scale uv so the ellipse edge sits at length 1 despite the half-pixel margin.
  v_uv = a_corner * (radius / (vec2(size * i_aspect, size) * 0.5));
  v_alpha = i_alpha * coverage;
  v_aa = 2.0 / size;
}`;

export const STAMP_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
in float v_alpha;
in float v_aa;
uniform float u_hardness;
out vec4 o_color;
void main() {
  float d = length(v_uv);
  float inner = min(u_hardness, 1.0 - v_aa);
  float a = (1.0 - smoothstep(inner, 1.0 + v_aa * 0.5, d)) * v_alpha;
  o_color = vec4(a);
}`;

export const QUAD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
out vec2 v_uv;
void main() {
  v_uv = a_corner * 0.5 + 0.5;
  gl_Position = vec4(a_corner, 0.0, 1.0);
}`;

/** Tints the stroke coverage and writes it premultiplied (used to merge into the layer). */
export const MERGE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_stroke;
uniform vec3 u_color;
uniform float u_opacity;
out vec4 o_color;
void main() {
  float a = texture(u_stroke, v_uv).a * u_opacity;
  o_color = vec4(u_color * a, a);
}`;

export const VIEW_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
uniform vec2 u_docSize;
uniform vec2 u_viewSize;     // CSS px
uniform vec2 u_translate;    // CSS px
uniform vec2 u_rotScale;     // (cos, sin) * scale
out vec2 v_uv;
void main() {
  v_uv = a_corner * 0.5 + 0.5;
  vec2 doc = v_uv * u_docSize;
  vec2 screen = u_translate + vec2(u_rotScale.x * doc.x - u_rotScale.y * doc.y,
                                   u_rotScale.y * doc.x + u_rotScale.x * doc.y);
  gl_Position = vec4(screen.x / u_viewSize.x * 2.0 - 1.0, 1.0 - screen.y / u_viewSize.y * 2.0, 0.0, 1.0);
}`;

/** Paper + layer + live stroke (committed part and preview), composited for the screen. */
export const VIEW_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_layer;
uniform sampler2D u_stroke;
uniform sampler2D u_preview;
uniform vec3 u_color;
uniform float u_opacity;
uniform float u_strokeActive;
out vec4 o_color;
void main() {
  vec4 layer = texture(u_layer, v_uv);
  vec3 rgb = layer.rgb + vec3(1.0) * (1.0 - layer.a);
  if (u_strokeActive > 0.5) {
    float s = texture(u_stroke, v_uv).a;
    float p = texture(u_preview, v_uv).a;
    float a = (s + p * (1.0 - s)) * u_opacity;
    rgb = u_color * a + rgb * (1.0 - a);
  }
  o_color = vec4(rgb, 1.0);
}`;
