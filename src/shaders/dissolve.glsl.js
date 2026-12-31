/**
 * 卡片（照片面）与颗粒（点精灵）共用的代码。
 * 两个 pass 用同一个 detached() 判断“这一点离开照片多少”，所以照片消失处恰好是颗粒出现处。
 *
 * 坐标 p：以卡片中心为原点的 CSS px。
 */
export const DISSOLVE = /* glsl */ `
precision highp float;
precision highp int;

uniform vec2 uCardSize;
uniform float uCorner;
uniform float uAlpha;
uniform vec2 uUvScale;       // 卡片 px -> 图集 uv
uniform vec2 uUvCenter;
uniform sampler2D uPhoto;    // 照片图集

uniform float uSeed;         // 每张照片固定，颗粒因此不会闪烁
uniform float uGrainSize;
uniform float uGrainSoftness;
uniform float uBlurLod;      // 景深虚化，以 mip 级数表示

// 两条溶解前沿：卡片在弧端进出（edge），以及入场（intro）。
// Dir 已按卡片尺寸归一化：dot(p, Dir) 在卡片范围内约为 -0.5..0.5。
uniform vec2 uEdgeDir;
uniform float uEdgeProgress; // 0 完整 .. 1 全部散开
uniform vec2 uIntroDir;
uniform float uIntroProgress;
uniform float uFrontBand;    // 前沿过渡带宽度，相对卡片

uniform float uEdgeHeat;
uniform float uIntroHeat;
uniform float uHeatClock;

const vec3 LUMA = vec3(.2126, .7152, .0722);
const float PI = 3.14159;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(.1031, .11369, .13787));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float roundedRect(vec2 p) {
  vec2 q = abs(p) - uCardSize * .5 + uCorner;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - uCorner;
}

// 一条前沿扫过 p 的程度。jitter 在两端收为 0，保证完整/散尽时没有残留。
float frontAt(vec2 p, vec2 dir, float progress, float jitter) {
  if (progress <= 0. || progress >= 1.) return progress;
  float d = (progress - .5) * (1. + uFrontBand) + dot(p, dir);
  return clamp(.5 + d / uFrontBand + jitter * min(1., 12. * min(progress, 1. - progress)), 0., 1.);
}

// 0 = 仍在照片上，1 = 完全飞散。只依赖位置与进度，因此可逆。
float detached(vec2 p) {
  float fibre = hash(floor((p + uCardSize * .5) / max(.72, uGrainSize)) + uSeed) - .5;
  float ripple = .048 * sin(p.y * .11 + uSeed) + .034 * sin(p.x * .127 + p.y * .17 + uSeed);
  float jitter = .335 * fibre + .91 * ripple;
  return max(frontAt(p, uEdgeDir, uEdgeProgress, jitter),
             frontAt(p, uIntroDir, uIntroProgress, jitter));
}

// p 处的热度；behind 为 p 落后于最近一条前沿的距离。
float heatAt(vec2 p, out float behind) {
  behind = .5 - uEdgeProgress * (1. + uFrontBand) - dot(p, uEdgeDir);
  if (uIntroProgress <= 0.) return uEdgeHeat;
  float introBehind = .5 - uIntroProgress * (1. + uFrontBand) - dot(p, uIntroDir);
  float amount = uEdgeProgress <= 0. ? uIntroHeat
    : mix(uEdgeHeat, uIntroHeat, smoothstep(-.04, .04, behind - introBehind));
  behind = uEdgeProgress <= 0. ? introBehind : min(behind, introBehind);
  return amount;
}

// 冰蓝色阶：近黑 -> 深蓝 -> 天蓝 -> 霜白
vec3 icePalette(float v) {
  vec3 c = mix(vec3(.012, .024, .081), vec3(.062, .15, .53), smoothstep(.02, .33, v));
  c = mix(c, vec3(.09, .40, .95), smoothstep(.28, .51, v));
  c = mix(c, vec3(.19, .71, 1.), smoothstep(.48, .68, v));
  c = mix(c, vec3(.68, .92, 1.), smoothstep(.64, .83, v));
  return mix(c, vec3(.968, .992, 1.), smoothstep(.78, .98, v));
}
`;

/** 透视投影，仅顶点着色器使用 */
export const PROJECT = /* glsl */ `
uniform vec2 uViewport;      // CSS px
uniform vec2 uCenter;
uniform vec3 uAxisX, uAxisY; // 卡片局部坐标轴在屏幕空间中的方向

vec4 project(vec2 p) {
  vec3 a = uAxisX * p.x + uAxisY * p.y;
  float w = 1. - a.z / 660.; // 等价于 CSS perspective(660px)
  return vec4(((uCenter - uViewport * .5) * w + a.xy) * vec2(2., -2.) / uViewport, 0., w);
}
`;
