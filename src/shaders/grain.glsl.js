import { DISSOLVE, PROJECT } from './dissolve.glsl.js';

/** 每个顶点是卡片上的一格像素；格子由 gl_VertexID 推出，不需要顶点缓冲。 */
export const GRAIN_VERTEX = /* glsl */ `#version 300 es
${DISSOLVE}${PROJECT}
uniform float uPixelRatio;
uniform float uHighlight;    // 深色主题下前景颗粒提亮
uniform float uColumns;      // 每行颗粒数
uniform float uSpread;       // 飞散距离，px
uniform float uDepth;        // 景深强度
uniform float uVariation;
uniform float uPull;
uniform float uSaturation;

out vec4 vTint;
out float vDefocus;

void main() {
  vDefocus = 0.;
  int columns = int(uColumns);
  vec2 cell = vec2(gl_VertexID % columns, gl_VertexID / columns);
  float pitch = uCardSize.x / uColumns;

  // 每颗粒的固定随机数
  vec2 key = cell + vec2(uSeed, uSeed * 7.);
  float a = hash(key), b = hash(key + 17.82), j = hash(key + 36.3);
  float lane = hash(key + vec2(5.1, 12.8));
  float z = hash(key + vec2(63.14, 19.2));      // 深度层
  float seed = hash(key + vec2(91.71, 7.53));   // 明暗

  vec2 p = (cell + .5 + vec2(a - .5, b - .5) * .92) * pitch - uCardSize * .5;
  float t = detached(p);
  if (t <= 0. || t >= 1. || roundedRect(p) > .12) { // 未脱落或已消失：移出裁剪空间
    gl_Position = vec4(3., 3., 0., 1.);
    gl_PointSize = 1.;
    vTint = vec4(0.);
    return;
  }

  // --- 路径：沿前沿法线飞出，切向带卷曲 ---
  vec2 normal = uEdgeProgress > uIntroProgress ? uEdgeDir : uIntroDir;
  normal /= max(.00001, length(normal));
  vec2 tangent = vec2(-normal.y, normal.x);
  float curl = sin(p.y * .082 + uSeed) + .5 * sin(p.x * .103 + uSeed * .7);
  float phase = 6.283185 * lane + 1.47 * curl;
  float across = (j - .5) * (1.28 + .71 * t) + .23 * sin(phase + 3.7 * t) * sin(PI * t) + .13 * curl;
  float along = (.22 + .80 * a + .16 * curl) + .27 * uPull;
  float speed = .51 + .7 * b + .35 * lane;
  vec2 travel = p + (normal * along + tangent * across) * uSpread * speed * (t * (.31 + .69 * t));

  // --- 景深：少数贴近镜头，多数退到后面 ---
  float far = 1. - smoothstep(.08, .56, z);
  float near = smoothstep(.73, .986, z);
  float depth = uDepth * smoothstep(.024, .45, t);
  travel += depth * (.38 * near - .25 * far) * (travel - p);
  gl_Position = project(travel);

  // --- 颜色：取自照片同一位置 ---
  float lod = clamp(.86 + uBlurLod, 1., 3.8);
  vec3 color = textureLod(uPhoto, uUvCenter + p * uUvScale, lod).rgb;
  if (uEdgeHeat + uIntroHeat > .001) {
    float behind;
    float energy = heatAt(p, behind);
    float u = .15 + .69 * dot(color, LUMA) + .087 * sin(uHeatClock * 1.82 + uSeed + p.y * .11) + .08 * (a - .5);
    color = mix(color, icePalette(u), min(.92, energy * (.86 - .45 * t)));
  }
  float feather = uGrainSoftness * smoothstep(.025, .35, t);
  color *= 1. + depth * ((.14 - .12 * feather) * near - .41 * far);
  color += max(vec3(0.), 1. - color) * ((.19 - .14 * feather) * near * depth * uHighlight);
  color = min(vec3(1.), color);
  float nearWeight = smoothstep(.38, .94, z);
  color += (vec3(1.) - color) * (.11 + .17 * seed) * nearWeight * uHighlight * smoothstep(.03, .46, t);
  color = mix(vec3(dot(color, LUMA)), color, uSaturation);

  // --- 透明度与大小 ---
  float tone = clamp(.76 * seed + .24 * z, 0., 1.);
  float variation = mix(1., .075 + 1.52 * tone * tone, uVariation);
  float life = smoothstep(.005, .153, t) * (1. - smoothstep(.60 + .17 * seed, 1., t));
  float exposure = (.84 + .35 * nearWeight) * (1. - .25 * t) * (1. - .35 * far);
  float alpha = uAlpha * min(1., life * variation * exposure);

  float fine = uGrainSize * (1.07 + .72 * a) * (.94 + .18 * seed) * (1. + depth * (.38 * near - .12 * far));
  float size = mix(min(pitch, 1.) * 1.54, fine, smoothstep(.02, .55, t)); // 刚脱落时盖住接缝，随后变细
  float nativeSize = size * uPixelRatio;
  vDefocus = mix(depth * (.89 * far + .34 * near), 1., uGrainSoftness * (.19 + .43 * smoothstep(.04, .72, t)));
  gl_PointSize = max(1.16, nativeSize) + uPixelRatio * .54 * vDefocus;
  alpha *= clamp(nativeSize / 1.08, .46, 1.); // 小于一个像素时以透明度代替尺寸
  vTint = vec4(color * alpha, alpha);
}`;

export const GRAIN_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec4 vTint;
in float vDefocus;
uniform float uGrainSoftness;
uniform float uSettle;       // 凝聚时颗粒更饱满，便于与照片衔接
out vec4 outColor;

void main() {
  vec2 q = gl_PointCoord - .5;
  float d2 = dot(q, q);
  float core = 1. - smoothstep(.0625 - .041 * uSettle, .26 + .049 * uSettle, d2);
  core = mix(core, 1. - smoothstep(.004, .26, d2), uGrainSoftness * .87);
  float soft = 1. - smoothstep(0., .25, d2);
  outColor = vTint * mix(core, soft * soft, vDefocus);
}`;
