// 所有可调参数的默认值；createHero({ config }) 可按实例覆盖其中任意几项。
// 长度单位是 CSS px（在 scale = 1 的基准尺寸下），时间单位写在注释里。

/** 转盘与卡片 */
const ring = {
  diameter: 834,
  gap: 96.7,            // 相邻卡片之间的最小间隙
  corner: 8,
  pace: 32,             // 自转速度，px/s（沿弧长）
  size: { square: 83.6, portrait: 73.7, landscape: 113.9 }, // 各画幅的宽度
  tilt: { x: 8, y: -11.5, z: 5.5 }, // 卡片固有的 3D 倾角，度
  parallax: 1,          // 指针视差强度
  recede: 0.35,         // 远处/边缘卡片的虚化与变暗强度
};

/** 卡片在圆弧两端溶解成颗粒、再凝聚 */
const dissolve = {
  bandTime: 2.2,        // 溶解带的宽度系数（与 zone 相乘）
  zone: 172,
  entryOffset: -170,    // 单位 0.01px；负值使溶解略微推迟，-170 即 1.7px
  ease: 1,              // 1 = 线性
  reach: 30,            // 颗粒飞离的距离
  pull: 1,              // 颗粒沿轨道方向的牵引，0..1.4
  fade: 0.59,           // 溶解时纸面的淡出量
  grainSize: 0.25,      // 颗粒最小尺寸
  grainVariation: 1,    // 颗粒之间的明暗差异
  grainDepth: 1,        // 颗粒的前后景深
};

/** 溶解边缘的冷色“灼热”描边，只出现在正在凝聚的一侧 */
const heat = { amount: 0.4, glow: 2.4, reach: 0.95, flow: 1 };

/** 入场 */
const intro = { distance: 16, stagger: 0.125, duration: 1.08 / 1.15, strength: 0.01 };

/** 指针悬停 */
const hover = {
  time: 480,            // ms，越大越慢
  streakStretch: 8,     // 指针甩动时照片的拉伸
  streakBlur: 40,       // 指针甩动时照片的拖影
  beamWidth: 0.5,       // 对应光束加宽的比例
  beamChroma: 2,
  beamSplit: 0.039,
  beamFlow: 2.05,
};

/** 点击按钮后的散场 */
const exit = { duration: 510, range: 6, blur: 1.65 }; // duration: ms

/** 从按钮射向每张卡片的棱镜光束 */
const beam = {
  strength: 0.48,
  width: 1.3,
  turn: 0.36,           // 弯曲程度
  split: 0.24,          // RGB 色散
  rate: 1,              // 时间流速
  span: 0.03,           // 光源在按钮上的展开宽度
  softness: 0.24,
  saturation: 0.75,     // 同时用于颗粒的饱和度
  tint: 0.69,           // 光束取图片颜色的浓度：0 = 白光，1 = 完全染色
  tintDetail: 1,        // tint > 0 时有效。1 = 随图片边缘各处变色，0 = 整条光束只用一个主色
  clearance: 5,         // 按钮周围留白
  pulse: 1.8,
};

/** 卡片朝向光源一侧的边缘柔化 */
const rim = { blur: 0.44, depth: 8, reach: 32 };

/** 背景字符画 */
const ascii = {
  glyphs: '·:;=+x*/%X#@',  // 由暗到亮
  cell: 4,
  renderer: 'auto',     // auto = GPU，不可用时自动换成 Canvas 2D；'2d' = 始终用 Canvas 2D。仅创建时有效
  zoom: 0.99,
  spread: 0.7,          // 覆盖范围：0 = 只在文案上方居中；1 = 铺满整个舞台，延伸到文案后面
  motion: 0.96,
  halo: 30,
  haloFlow: 1.82,
  strength: { dark: 0.18, light: 0.65 },
};

const button = { width: 124, height: 40, radius: 10 }; // 文字大小随高度变化

/** 舞台 */
const stage = {
  heightScale: 0.85,    // 高度系数，越小上下越紧凑
  fill: 0,              // 0 = 基准尺寸；0..1 = 整体等比缩放，使高度占到视口的这个比例（宽度放不下时以宽度为准）
};

export const DEFAULTS = { ring, dissolve, heat, intro, hover, exit, beam, rim, ascii, button, stage };

const isGroup = (value) => typeof value === 'object' && value !== null;

/** 默认值 + 覆盖项 -> 新对象。写错的参数名直接报错，避免静默失效。 */
export function resolveConfig(overrides = {}, defaults = DEFAULTS, path = 'config') {
  const result = {};
  for (const key in defaults) result[key] = isGroup(defaults[key]) ? resolveConfig({}, defaults[key]) : defaults[key];
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) continue;
    const where = `${path}.${key}`;
    if (!Object.hasOwn(defaults, key)) throw new TypeError(`未知参数 ${where}，可用：${Object.keys(defaults).join(', ')}`);
    if (typeof value !== typeof defaults[key] || isGroup(value) !== isGroup(defaults[key])) throw new TypeError(`${where} 应为 ${typeof defaults[key]}`);
    result[key] = isGroup(value) ? resolveConfig(value, defaults[key], where) : value;
  }
  return result;
}

/** 就地更新：各模块持有同一个对象，下一帧即生效 */
export function updateConfig(config, overrides) {
  const assign = (target, source) => {
    for (const key in source) isGroup(source[key]) ? assign(target[key], source[key]) : target[key] = source[key];
  };
  assign(config, resolveConfig(overrides, config));
}
