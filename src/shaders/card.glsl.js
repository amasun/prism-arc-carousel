import { DISSOLVE, PROJECT } from './dissolve.glsl.js';

const RIM_UNIFORMS = /* glsl */ `
uniform vec2 uRimDir;        // 卡片空间中指向光源的方向
uniform float uRimDepth;     // 向内柔化多深
uniform float uRimReach;     // 向外拖出多远
`;

export const CARD_VERTEX = /* glsl */ `#version 300 es
${DISSOLVE}${PROJECT}${RIM_UNIFORMS}
out vec2 vPos;

void main() {
  vec2 quad[6] = vec2[6](vec2(-1,-1), vec2(1,-1), vec2(-1,1), vec2(-1,1), vec2(1,-1), vec2(1,1));
  // 四边形要比卡片大，容纳虚化边缘和朝光源拖出的尾迹
  vec2 extent = uRimDepth > .01 ? uRimDir * uRimReach : vec2(0.);
  vPos = quad[gl_VertexID] * (uCardSize * .5 + max(1.5, .49 * exp2(uBlurLod)) + abs(extent) * .5) + extent * .5;
  gl_Position = project(vPos);
}`;

export const CARD_FRAGMENT = /* glsl */ `#version 300 es
${DISSOLVE}${RIM_UNIFORMS}
in vec2 vPos;
out vec4 outColor;

uniform float uDissolving;    // > 0 时才计算溶解
uniform float uRimStrength;
uniform float uStreakFocus;   // 悬停拖影的启用程度
uniform float uStreakStretch;
uniform float uStreakBlur;
uniform vec2 uStreakMotion;   // 指针速度（卡片空间）
uniform vec2 uStreakAnchor;   // 指针位置（卡片空间）
uniform float uHeatGlow;
uniform float uHeatReach;
uniform bool uCheapHeat;      // 掉帧时省去宽核采样

// 当前照片在图集中的格子；所有采样都夹在格子内，避免串到邻图
struct Tile { vec2 center; vec2 halfSize; vec2 texel; };

vec2 clampToTile(vec2 uv, Tile tile, float lod, float texels) {
  vec2 safe = tile.halfSize - exp2(ceil(lod)) * texels * tile.texel;
  return clamp(uv, tile.center - safe, tile.center + safe);
}

float lumaAt(vec2 uv, Tile tile, float lod) {
  return dot(textureLod(uPhoto, clampToTile(uv, tile, lod, .65), lod).rgb, LUMA);
}

vec2 lumaGradient(vec2 uv, Tile tile, float reach, float lod) {
  vec2 dx = vec2(uUvScale.x * reach, 0.), dy = vec2(0., uUvScale.y * reach);
  return vec2(lumaAt(uv + dx, tile, lod) - lumaAt(uv - dx, tile, lod),
              lumaAt(uv + dy, tile, lod) - lumaAt(uv - dy, tile, lod));
}

// 朝光源一侧：向内变糊、向外拖尾。改写采样位置、lod 和 alpha。
void softenRim(float aa, inout vec2 src, inout float lod, inout float alpha) {
  vec2 dist = (uCardSize * .5 - sign(uRimDir) * vPos) / max(abs(uRimDir), vec2(.0001));
  float inside = min(dist.x, dist.y); // 沿光线方向到边缘的距离，卡外为负
  float soften = 1. - smoothstep(0., uRimDepth, inside);
  float reach = uRimReach * smoothstep(0., 4., uRimDepth);
  float outside = clamp(-inside / max(.01, reach), 0., 1.);
  float amount = min(1., uRimStrength / .60);
  float boost = max(0., (uRimStrength - .60) / .40);
  float join = mix(.39, .19, boost) * smoothstep(0., 6., reach);
  float opacity = mix(1., join, soften) * exp2(-4.6 * outside) * (1. - smoothstep(.65, 1., outside));

  src -= uRimDir * (max(-inside, 0.) + uRimDepth * (.23 * soften * amount + .26 * outside));
  lod += amount * (soften * (min(3.4, log2(1. + uRimDepth * .58)) + boost * 1.4) + outside * 1.8);
  float feather = aa + soften * min(uRimDepth * .39, 4.) + outside * reach * .53;
  float coverage = 1. - smoothstep(-feather * .57, feather * .57, roundedRect(src));
  alpha = mix(alpha, coverage * opacity, amount);
}

// 单级 mip 不够柔，再叠一圈六点圆盘
vec3 defocusDisk(vec3 color, vec2 uv, Tile tile, float mip) {
  vec2 reach = (exp2(uBlurLod) - 1.) * .355 * uUvScale;
  vec3 total = color * 2.;
  for (int k = 0; k < 6; k++) {
    float a = 1.04719755 * float(k) + .27;
    total += textureLod(uPhoto, clampToTile(uv + vec2(cos(a), sin(a)) * reach, tile, mip, .6), mip).rgb;
  }
  return mix(color, total * .125, smoothstep(1.8, 2.85, uBlurLod));
}

// 悬停拖影：以指针为锚点拉伸 uv，再沿运动方向积分
vec3 streak(vec2 p, vec2 uv, Tile tile, float mip) {
  vec2 radial = p - uStreakAnchor;
  float falloff = smoothstep(.045, .85, length(radial / uCardSize));
  vec2 axis = (radial + uStreakMotion * 3.1) * uUvScale;
  float zoom = uStreakStretch * uStreakFocus * (.56 + .44 * falloff);
  vec2 start = uv - axis * (zoom / (1. + zoom));
  vec2 trail = axis * (uStreakBlur * uStreakFocus * (.16 + .84 * falloff));

  float texels = length(trail / tile.texel) * exp2(-mip);
  int taps = clamp(int(ceil(texels * .75)), 1, 14);
  float lod = min(5.2, mip + max(0., log2(max(texels, 1.) / float(taps)) - .28));
  vec3 color = vec3(0.);
  for (int j = 0; j < taps; j++) {
    float t = (float(j) + .5) / float(taps);
    color += textureLod(uPhoto, clampToTile(start - trail * t, tile, lod, .6), lod).rgb * (1.5 - t);
  }
  return color / float(taps);
}

// 溶解前沿后方的冷光：沿照片轮廓流动，像正在显影
vec3 heatGlow(vec3 color, vec2 p, vec2 uv, Tile tile, vec2 slope) {
  float behind;
  float amount = heatAt(p, behind);
  if (behind > uHeatReach + .12 || amount < .001) return color;

  float pitch = clamp(min(uCardSize.x, uCardSize.y) * .017, .9, 2.);
  float lod = clamp(log2(uUvScale.x / tile.texel.x * pitch), .7, 2.9);
  vec2 broad = uCheapHeat ? slope : lumaGradient(uv, tile, pitch * 3.2, lod + 1.65);
  float edge = smoothstep(.054, .42, length(slope));  // 细轮廓
  float halo = smoothstep(.063, .52, length(broad));  // 宽光晕
  float luma = dot(color, LUMA);

  // 沿等亮度线平流的波纹
  vec2 normal = (slope + .7 * broad) / (.12 + length(slope + .7 * broad));
  vec2 v = p / uCardSize * vec2(7., 8.) + .68 * normal;
  float clock = uHeatClock * 1.82 + uSeed;
  float stream = sin(v.y * 1.33 + clock + .91 * sin(v.x - clock * .59 + 2.5 * luma));
  float swell = .55 * stream + .45 * sin(v.x + v.y * .82 - 1.4 * clock + 2.4 * luma + stream);
  float current = .5 + .5 * sin(4.7 * luma + dot(normal, vec2(1.94, 1.6)) + 3.1 * swell + clock * .74);

  float lag = behind + .057 * swell + .038 * (luma - .5);
  float warm = amount * (1. - smoothstep(.015, uHeatReach, lag));
  float core = edge * (.23 + .77 * current * current);
  float bloom = halo * (.30 + .70 * current);
  float temperature = .14 + .55 * luma + .13 * swell + .09 * current + uHeatGlow * (.25 * core + .09 * bloom);

  vec3 body = mix(color, icePalette(temperature), clamp(warm * (.33 + .35 * edge + .34 * halo), 0., 1.));
  vec3 light = mix(vec3(.064, .24, 1.), vec3(.29, .78, 1.), smoothstep(.38, .7, temperature));
  vec3 radiance = uHeatGlow * warm * (light * .53 * bloom + vec3(.63, .90, 1.) * 1.24 * core);
  return 1. - (1. - body) * exp(-radiance); // 滤色式叠加，不会过曝
}

void main() {
  float d = roundedRect(vPos), aa = max(fwidth(d), .35);
  float feather = aa + .76 * max(0., exp2(uBlurLod) - 1.);
  float alpha = 1. - smoothstep(-feather * .57, feather * .57, d);
  float lod = uBlurLod;

  vec2 src = vPos;
  if (uRimDepth > .01) softenRim(aa, src, lod, alpha);

  vec2 p = clamp(src, -uCardSize * .5, uCardSize * .5);
  if (uDissolving > .0001) {
    float split = detached(p);
    alpha *= 1. - smoothstep(.021, .16 + .20 * uGrainSoftness, split);
    lod += (.75 + 1.05 * uGrainSoftness) * smoothstep(0., .24, split);
  }

  // 用未变形的坐标算 mip；拖尾区 uv 导数接近 0，直接用会变锐
  vec2 dp = vec2(length(dFdx(vPos)), length(dFdy(vPos)));
  if (alpha < .001) discard;

  vec2 atlasSize = vec2(textureSize(uPhoto, 0));
  vec2 cell = .25 * atlasSize.x / atlasSize; // 四列正方形格子
  Tile tile = Tile((floor(uUvCenter / cell) + .5) * cell, .5 * cell, 1. / atlasSize);
  float mip = clamp(log2(max(dp.x, dp.y) * uUvScale.x * atlasSize.x) + lod, 0., 5.2);
  vec2 uv = clampToTile(uUvCenter + p * uUvScale, tile, mip, .6);

  vec3 color = textureLod(uPhoto, uv, mip).rgb;
  if (uBlurLod > 1.8 && uStreakFocus < .001 && uDissolving < .12) color = defocusDisk(color, uv, tile, mip);
  if (uStreakFocus > .001) color = streak(p, uv, tile, mip);
  if (uEdgeHeat + uIntroHeat > .001) {
    float luma = dot(color, LUMA);
    vec2 slope = vec2(dFdx(luma), -dFdy(luma)) * clamp(2.2 / max(dp.x, dp.y), 1., 5.);
    color = heatGlow(color, p, uv, tile, slope);
  }

  alpha *= uAlpha;
  outColor = vec4(color * alpha, alpha); // 预乘 alpha
}`;
