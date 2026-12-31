export const MAX_BEAMS = 24;

/** 每张卡片一个实例：从按钮（u = 0）展开到卡片（u = 1）的四边形 */
export const BEAM_VERTEX = /* glsl */ `#version 300 es
uniform float uWidth;
uniform vec2 uViewport;
uniform float uSourceY;            // 光源（按钮中心）高度
uniform vec4 uGeometry[${MAX_BEAMS}]; // 卡片 x, 卡片 y（相对光源）, 光源 x, 半宽
uniform vec4 uOptics[${MAX_BEAMS}];   // 长度, 曝光, 种子, 卡片半深
uniform vec4 uHover[${MAX_BEAMS}];    // 加宽, 加饱和, 色散, 时间偏移
uniform vec3 uTint[${MAX_BEAMS}];     // 照片主色
uniform vec4 uFacing[${MAX_BEAMS}];   // 卡片坐标系中光束的方向, 卡片半宽, 半高
uniform vec4 uCrop[${MAX_BEAMS}];     // 卡片中心的图集 uv, 每 px 对应的 uv

out vec2 vPoint;                   // 相对光源的页面坐标
out vec2 vLocal;                   // x: 横向 px, y: 0..1 纵向
flat out vec4 vOptics;
flat out vec4 vHover;
flat out float vRadius;
flat out vec3 vTint;
flat out vec4 vFacing;
flat out vec4 vCrop;

void main() {
  vec4 geometry = uGeometry[gl_InstanceID];
  vOptics = uOptics[gl_InstanceID];
  vHover = uHover[gl_InstanceID];
  vRadius = geometry.w;
  vTint = uTint[gl_InstanceID];
  vFacing = uFacing[gl_InstanceID];
  vCrop = uCrop[gl_InstanceID];
  vec2 origin = vec2(geometry.z, 0.);
  vec2 axis = geometry.xy - origin;
  vec2 normal = vec2(-axis.y, axis.x) / vOptics.x;
  float u = float(gl_VertexID >> 1);
  float side = float(gl_VertexID & 1) * 2. - 1.;
  float x = side * (vRadius * (2.35 + 1.81 * max(0., uWidth * (1. + vHover.x) - 1.)) + 16.);
  vLocal = vec2(x, u);
  vPoint = origin + axis * u + normal * x;
  gl_Position = vec4(vPoint.x * 2. / uViewport.x, 1. - (vPoint.y + uSourceY) * 2. / uViewport.y, 0., 1.);
}`;

export const BEAM_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vPoint;
in vec2 vLocal;
flat in vec4 vOptics;
flat in vec4 vHover;
flat in float vRadius;
flat in vec3 vTint;
flat in vec4 vFacing;
flat in vec4 vCrop;
out vec4 outColor;

uniform float uWidth;
uniform vec2 uViewport;
uniform float uSourceY;
uniform float uTime;
uniform float uStrength;
uniform bool uLightTheme;
uniform float uButtonHover;
uniform float uSoftness;
uniform float uSaturation;
uniform float uTintAmount;   // 0 = 白光，1 = 完全取照片颜色
uniform float uTintDetail;   // 0 = 只用主色，1 = 随照片边缘变色
uniform sampler2D uPhotos;   // 缩小的图集
uniform float uClearance;
uniform float uPulse;
uniform float uTurn;
uniform float uSplit;
uniform float uLean;         // 指针横向位置带来的整体倾斜
uniform vec3 uButton;        // 半宽, 半高, 圆角
uniform vec3 uCopy;          // 文案中心 y, 半宽, 半高
uniform sampler2D uNoise;    // 128x128 白噪声

// 光束横向位置 x（卡片两侧约为 ±1）正对着的那处照片边缘的颜色
vec3 edgeColor(float x) {
  vec2 toLight = -vFacing.xy, halfSize = vFacing.zw;
  vec2 p = clamp(vec2(-vFacing.y, vFacing.x) * x * vRadius, -halfSize, halfSize);
  // 从 p 沿光的方向走到卡片边缘
  vec2 side = vec2(toLight.x < 0. ? -1. : 1., toLight.y < 0. ? -1. : 1.);
  vec2 steps = (halfSize * side - p) / (side * max(abs(toLight), vec2(1e-4)));
  p = clamp(p + toLight * min(steps.x, steps.y), -halfSize * .94, halfSize * .94);
  vec3 color = textureLod(uPhotos, vCrop.xy + p * vCrop.zw, 2.).rgb;
  // 与主色同样提亮，主要保留色相；很暗的边缘仍然偏暗
  color /= max(max(color.r, max(color.g, color.b)), .3);
  return color * min(1.7, inversesqrt(max(.01, dot(color, vec3(.213, .715, .072)))));
}

vec3 gaussian(vec3 q) { return exp2(-q * q); }

void main() {
  float len = vOptics.x, seed = vOptics.z;
  float t = uTime + vHover.w, u = vLocal.y;

  // 三处淡出：按钮外沿、卡片内侧、舞台底部
  float corner = min(uButton.y, uButton.z);
  vec2 q = abs(vPoint) - uButton.xy + corner;
  float clear = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - corner;
  float y = vPoint.y + uSourceY;
  float base = smoothstep(uClearance, uClearance + 88., clear)
    * smoothstep(.12, .89, (1. - u) * len / vOptics.w)
    * (1. - smoothstep(uViewport.y - 74., uViewport.y - 9., y));
  if (base < .001) { outColor = vec4(0.); return; }

  // 摆动、弯曲、色散都乘以 arc，在光源和卡片两端归零
  float arc = 4. * u * (1. - u);
  float flow = log(.21 + u) + .325 * t; // 对数坐标：越靠近光源越密
  float phase = seed + t * .52;
  float lean = .37 * sin(phase + u * 4.2) + .17 * sin(6.5 * u + .73 * t - seed * .61) + uLean;

  float spread = smoothstep(.045, .35, u) * (1. - .59 * smoothstep(.62, 1., u));
  float hover = smoothstep(.08, .40, u) * (1. - smoothstep(.72, 1., u));
  float widen = (1. + (uWidth - 1.) * spread) * (1. + vHover.x * hover);
  float halfWidth = vRadius * (.19 + .81 * u) * (.96 + .13 * sin(flow * 6.3 + seed * .9)) * widen;
  float x = (vLocal.x - vRadius * (arc * uTurn * lean)) / halfWidth;
  if (abs(x) > 2.62) { outColor = vec4(0.); return; }

  // 沿光束行进的明暗脉冲
  float field = texture(uNoise, vec2(.171 * seed + .012 * flow, .039 * flow + seed * .67)).r;
  float front = .5 + .5 * cos(7.8 * flow + seed * .71 + .78 * field);
  float wave = max(.1, mix(.775, .49 + .45 * front + .12 * field, uPulse));

  // 色散：同一剖面在三个横向偏移处求值，分别作为 R、G、B
  float bend = uTurn * .15 * sin(flow * 5.1 + seed * .37);
  float separation = mix(min(uSplit, vHover.z), vHover.z, hover);
  float shift = separation * (.055 + .203 * arc) * (.79 + .25 * front) * smoothstep(10., 108., clear);
  vec3 rgb = vec3(x - bend) + vec3(-shift, 0., shift);

  // 焦散剖面：宽底光 + 主芯 + 三条细丝
  float branch = .275 * sin(seed + t * .39 + u * 3.9);
  vec3 core = rgb - branch;
  vec3 focusing = core + .1 * uTurn * sin(3. * core + flow * 7. + seed);
  vec3 outer = rgb + .41 + branch * .69 + .21 * cos(5.3 * flow + seed + rgb * 1.3);
  vec3 inner = rgb - .4 + branch * .25 + .13 * sin(6.7 * flow - seed + rgb * 1.7);
  vec2 optical = vec2((x + seed) * 3.1, flow * 3.5 + seed * 6.97);
  vec3 streak = texture(uNoise, (optical + .5) / 128.).rgb;
  vec3 stripe = texture(uNoise, (optical * vec2(3.35, .64) + .5) / 128.).rgb;
  float detail = exp2((.5 - uSoftness) * 2.4);
  float broaden = smoothstep(1., 2.38, widen);

  vec3 light = .156 * gaussian(rgb * 1.09)
    + .23 * gaussian(core * 2.0 * sqrt(detail))
    + .34 * gaussian(focusing * detail * mix(6.9, 4.7, broaden))
    + .25 * gaussian(outer * detail * mix(5.4, 4.1, broaden)) * (.45 + .55 * streak.b)
    + .19 * gaussian(inner * detail * mix(7.8, 5.4, broaden)) * (.5 + .5 * stripe.g);
  light *= .74 + .36 * streak.g + .18 * stripe.r;
  light *= .956 + .044 * cos(88. * rgb + seed + flow * 1.2);
  light += .12 * gaussian(vec3(x) * .97) * (.55 + .45 * streak.x);
  float luminance = dot(light, vec3(.213, .715, .072));
  light = max(vec3(0.), mix(vec3(luminance), light, uSaturation * (1. + vHover.y * hover)));
  if (uTintAmount > 0.) { // 卡片端随边缘变色，靠近按钮时混成主色
    vec3 tint = vTint;
    if (uTintDetail > 0.) tint = mix(tint, edgeColor(x), uTintDetail * smoothstep(.12, .7, u));
    light *= mix(vec3(1.), tint, uTintAmount);
  }

  // 文案附近压暗，保证可读
  float mask = .095 + .905 * smoothstep(.60, 1.34, length(vec2(vPoint.x, y - uCopy.x) / uCopy.yz));
  if (uViewport.x < 729.) mask *= .99 - .82 * smoothstep(uCopy.x - 126., uCopy.x - 48., y);

  float strength = uStrength * vOptics.y * mask * base * wave * (.23 + .77 * smoothstep(.07, .65, u));
  vec3 energy = light * strength * (.38 + .038 * uButtonHover);
  energy *= 1. + .21 * min(1., vHover.y) * hover;
  float alpha = min(.53, max(max(energy.r, energy.g), energy.b));
  if (uLightTheme) { energy *= .64; alpha *= .85; }
  outColor = vec4(min(energy, vec3(alpha)), alpha);
}`;
