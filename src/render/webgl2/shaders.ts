export const STAMP_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;     // unit quad corner, -1..1
layout(location = 1) in vec2 i_pos;        // dab centre, document px
layout(location = 2) in vec2 i_shape;      // (major diameter, roundness)
layout(location = 3) in vec2 i_angleAlpha; // (rotation, alpha)
layout(location = 4) in vec3 i_color;      // straight colour
uniform vec2 u_docSize;
out vec2 v_uv;
out float v_alpha;
out float v_aa;
out vec3 v_color;
void main() {
  // Dabs thinner than one pixel are drawn one pixel wide and faded instead,
  // so hairlines stay continuous rather than breaking into dots.
  vec2 wanted = vec2(i_shape.x, i_shape.x * i_shape.y);
  vec2 size = max(wanted, vec2(1.0));
  float coverage = min(wanted.x, 1.0) * min(wanted.y, 1.0);
  vec2 radius = size * 0.5 + 0.5;
  vec2 local = a_corner * radius;
  float c = cos(i_angleAlpha.x);
  float s = sin(i_angleAlpha.x);
  vec2 pos = i_pos + vec2(c * local.x - s * local.y, s * local.x + c * local.y);
  gl_Position = vec4(pos / u_docSize * 2.0 - 1.0, 0.0, 1.0);
  // Scale uv so the shape edge sits at 1 despite the half-pixel margin.
  v_uv = a_corner * (radius / (size * 0.5));
  v_alpha = i_angleAlpha.y * coverage;
  v_aa = 2.0 / min(size.x, size.y);
  v_color = i_color;
}`;

export const STAMP_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 v_uv;
in float v_alpha;
in float v_aa;
in vec3 v_color;
uniform float u_hardness;
uniform int u_shape;              // -1 = round, otherwise layer of u_shapes
uniform sampler2DArray u_shapes;
uniform sampler2D u_grain;
uniform float u_grainStrength;
uniform float u_grainScale;       // document px per grain repeat
out vec4 o_color;
void main() {
  // Textures are sampled unconditionally so their derivatives stay defined.
  vec2 st = v_uv * 0.5 + 0.5;
  float inside = step(0.0, st.x) * step(0.0, st.y) * step(st.x, 1.0) * step(st.y, 1.0);
  float textured = texture(u_shapes, vec3(clamp(st, 0.0, 1.0), float(max(u_shape, 0)))).r * inside;
  float grain = texture(u_grain, gl_FragCoord.xy / u_grainScale).r;
  float d = length(v_uv);
  float inner = min(u_hardness, 1.0 - v_aa);
  float round = 1.0 - smoothstep(inner, 1.0 + v_aa * 0.5, d);
  float a = u_shape < 0 ? round : textured;
  a *= mix(1.0, grain, u_grainStrength);
  a *= v_alpha;
  o_color = vec4(v_color * a, a);
}`;

export const QUAD_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
out vec2 v_uv;
void main() {
  v_uv = a_corner * 0.5 + 0.5;
  gl_Position = vec4(a_corner, 0.0, 1.0);
}`;

/** Writes the stroke buffer scaled by the stroke opacity (used to merge into the layer). */
export const MERGE_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_stroke;
uniform float u_opacity;
out vec4 o_color;
void main() {
  o_color = texture(u_stroke, v_uv) * u_opacity;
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
uniform float u_opacity;
uniform int u_strokeMode;    // 0 = none, 1 = paint, 2 = erase
out vec4 o_color;
void main() {
  vec4 layer = texture(u_layer, v_uv);
  if (u_strokeMode != 0) {
    vec4 s = texture(u_stroke, v_uv);
    vec4 p = texture(u_preview, v_uv);
    vec4 stroke = (s + p * (1.0 - s.a)) * u_opacity;
    layer = u_strokeMode == 2 ? layer * (1.0 - stroke.a) : stroke + layer * (1.0 - stroke.a);
  }
  o_color = vec4(layer.rgb + vec3(1.0 - layer.a), 1.0);
}`;
