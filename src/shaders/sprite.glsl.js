/** 每个实例一个正方形，从贴图中取一格 */
export const SPRITE_VERTEX = /* glsl */ `#version 300 es
layout(location = 0) in vec4 aPlace;  // 左上角 x, y, 边长（CSS px）, 不透明度
layout(location = 1) in vec4 aSource; // 贴图中的左上角 x, y, 边长（像素）
uniform vec2 uViewport;               // CSS px
uniform float uOriginX;
out vec2 vTexel;
flat out vec4 vBounds;
flat out float vAlpha;

void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = aPlace.xy + corner * aPlace.z + vec2(uOriginX, 0.);
  gl_Position = vec4(p.x / uViewport.x * 2. - 1., 1. - p.y / uViewport.y * 2., 0., 1.);
  vTexel = aSource.xy + corner * aSource.z;
  vBounds = vec4(aSource.xy + .5, aSource.xy + aSource.z - .5);
  vAlpha = aPlace.w;
}`;

export const SPRITE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vTexel;
flat in vec4 vBounds;                 // 夹在格子内，避免串到邻格
flat in float vAlpha;
uniform vec2 uSheetSize;
uniform sampler2D uSheet;
out vec4 outColor;

void main() {
  outColor = texture(uSheet, clamp(vTexel, vBounds.xy, vBounds.zw) / uSheetSize) * vAlpha;
}`;
