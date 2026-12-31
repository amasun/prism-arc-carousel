import { COLUMNS, framePhoto } from '../atlas.js';
import { clamp, px, smooth } from '../math.js';
import { createSpritePainter } from './sprites.js';

const MAX_WIDTH = 1560;
const SAMPLES = 72;        // 每张照片缩到 72x72 取亮度
const GLYPH = 32;          // 字形贴图单格边长
const BLENDS = 16;         // 相邻两个字形之间的过渡级数
const HALO = 48;
const GLYPHS = 0, HALOS = 1; // 贴图下标
const HALO_COLORS = { // [冷色, 暖色]，各为中心到边缘三段
  light: [['#9ad8ec', '#64adcf', '#648aa5'], ['#f2c6a2', '#d99b73', '#bd9079']],
  dark: [['#bdeaf6', '#7ac7e5', '#5988af'], ['#ffdbb9', '#efae80', '#cf9676']],
};

const context = (width, height) => Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');

/** 细节多集中在比平均更暗的地方 = 主体偏暗。只是粗略猜测，不满意时用 photo.invert 指定 */
function subjectIsDark(luma, mean) {
  let weighted = 0, total = 0;
  for (let y = 1; y < SAMPLES - 1; y++) for (let x = 1; x < SAMPLES - 1; x++) {
    const i = y * SAMPLES + x;
    const detail = Math.abs(luma[i + 1] - luma[i - 1]) + Math.abs(luma[i + SAMPLES] - luma[i - SAMPLES]);
    weighted += detail * luma[i];
    total += detail;
  }
  return weighted < mean * total;
}

/** 照片 -> 归一化对比度的墨量图，并强化边缘。主体偏暗时反相，使主体始终由密集字符构成 */
function createInkMap(atlas, photo) {
  const ctx = context(SAMPLES, SAMPLES);
  ctx.imageSmoothingQuality = 'high';
  const { canvas: source, tileSize } = atlas, { tile, aspect } = photo;
  const crop = Math.min(aspect, 1) / framePhoto(photo, aspect, 1, 0, 0, 0).size;
  const inset = (1 - crop) * 0.5;
  ctx.drawImage(source, tileSize * ((tile % COLUMNS) + inset), tileSize * (Math.floor(tile / COLUMNS) + inset), tileSize * crop, tileSize * crop, 0, 0, SAMPLES, SAMPLES);
  const { data } = ctx.getImageData(0, 0, SAMPLES, SAMPLES);

  const luma = new Float32Array(SAMPLES * SAMPLES);
  let mean = 0, square = 0;
  for (let i = 0; i < luma.length; i++) {
    const v = (0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2]) / 255;
    luma[i] = v;
    mean += v;
    square += v * v;
  }
  mean /= luma.length;
  const deviation = Math.sqrt(Math.max(0.003, square / luma.length - mean * mean));
  const contrast = Math.min(1.85, 0.31 / deviation) * (photo.invert ?? subjectIsDark(luma, mean) ? -1 : 1);

  return luma.map((v, i) => {
    const x = i % SAMPLES;
    const left = luma[x ? i - 1 : i], right = luma[x < SAMPLES - 1 ? i + 1 : i];
    const up = luma[i >= SAMPLES ? i - SAMPLES : i], down = luma[i < luma.length - SAMPLES ? i + SAMPLES : i];
    const edge = Math.min(1, (Math.abs(left - right) + Math.abs(up - down)) * 0.97);
    const tone = clamp(((4 * v + left + right + up + down) / 8 - mean) * contrast + 0.48);
    return clamp(0.074 + 0.92 * smooth((tone - 0.08) * 1.23) + 0.31 * edge);
  });
}

/** 双线性采样；坐标单位为样本 */
function sample(map, u, v) {
  const x = clamp(u, 0, SAMPLES - 1.001), y = clamp(v, 0, SAMPLES - 1.001);
  const ix = Math.floor(x), iy = Math.floor(y), i = SAMPLES * iy + ix;
  const fx = x - ix, fy = y - iy;
  return (map[i] + fx * (map[i + 1] - map[i])) * (1 - fy)
    + (map[i + SAMPLES] + fx * (map[i + SAMPLES + 1] - map[i + SAMPLES])) * fy;
}

/** 字形贴图：横向是字符，纵向是与下一个字符的 B 样条混合，墨量变化时不会跳字 */
function createGlyphSheet(glyphs, light) {
  const count = glyphs.length;
  const source = context(count * GLYPH, GLYPH);
  source.font = 'bold 29px Menlo,monospace';
  source.textAlign = 'center';
  source.textBaseline = 'middle';
  source.fillStyle = light ? '#151515' : '#f5f5f5';
  for (let i = 0; i < count; i++) source.fillText(glyphs[i], GLYPH * i + 16, 17);

  const sheet = context(count * GLYPH, BLENDS * GLYPH);
  sheet.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i++) for (let row = 0; row < BLENDS; row++) for (let k = -1; k <= 2; k++) {
    const d = Math.abs(k - row / BLENDS);
    sheet.globalAlpha = d < 1 ? (4 - 6 * d ** 2 + 3 * d ** 3) / 6 : (2 - d) ** 3 / 6;
    sheet.drawImage(source.canvas, GLYPH * clamp(i + k, 0, count - 1), 0, GLYPH, GLYPH, GLYPH * i, GLYPH * row, GLYPH, GLYPH);
  }
  return sheet.canvas;
}

function createHaloSprites(light) {
  const ctx = context(2 * HALO, HALO);
  HALO_COLORS[light ? 'light' : 'dark'].forEach(([inner, middle, outer], i) => {
    const x = HALO / 2 + HALO * i;
    const gradient = ctx.createRadialGradient(x, 24, 0, x, 24, 24);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(0.26, `${middle}c4`);
    gradient.addColorStop(0.58, `${outer}35`);
    gradient.addColorStop(1, `${outer}00`);
    ctx.fillStyle = gradient;
    ctx.fillRect(HALO * i, 0, HALO, HALO);
  });
  return ctx.canvas;
}

/** 文案上方的字符网格，四周渐隐；每格记住上下左右邻居，供求梯度 */
function createGrid(width, height, copyTop, cell, zoom, spread) {
  const cells = [];
  const base = clamp(1.01 * height, 184, 490);
  const baseW = Math.min(496, Math.max(215, 1.32 * base), 0.46 * width);
  // 画面等比放大到铺满宽度，超出舞台的上下部分裁掉
  const scale = zoom * (1 + spread * (width / baseW - 1));
  const pictureH = base * scale, pictureW = baseW * scale;
  const bottom = copyTop + spread * (height - copyTop);
  const right = 0.5 * Math.min(pictureW, width);
  const left = -Math.floor(right / cell) * cell;
  const fadeBottom = clamp(0.34 * bottom, 36, 74);
  let above = [];
  for (let y = 0.5 * cell; y < bottom - 6; y += cell) {
    const v = 0.5 + (y - 0.5 * bottom) / pictureH;
    const stageFade = smooth(y / Math.min(66, 0.27 * height)) * smooth((height - y) / Math.min(98, 0.28 * height));
    if (stageFade < 0.008 || v < 0 || v >= 1) continue;
    const rowFade = smooth((bottom - 6 - y) / fadeBottom) * (zoom < 1 ? smooth(Math.min(v, 1 - v) / 0.14) : 1);
    if (rowFade < 0.012) continue;
    const row = [];
    for (let x = left, i = 0; x < right; x += cell, i++) {
      const u = 0.5 + x / pictureW;
      const sideFade = smooth((0.5 * width - Math.abs(x)) / Math.min(110, 0.22 * width));
      const fade = stageFade * rowFade * smooth(Math.min(u, 1 - u) / 0.193) * sideFade;
      if (fade < 0.012) continue;
      const item = { x, y, u: 71 * u, v: 71 * v, mask: fade ** 0.61, ink: 0, blurX: 0, luma: 0 };
      item.left = row[i - 1] ?? item;
      item.above = above[i] ?? item;
      item.left.right = item;
      item.above.below = item;
      item.right = item;
      item.below = item;
      row[i] = item;
      cells.push(item);
    }
    above = row;
  }
  return cells;
}

/** 目标画面 = 圆弧顶部左右两张卡片按位置交叉淡化，悬停卡片优先 */
function updateInk(cells, cards, inkOf, { dt, clampedDt, instant, motion }) {
  let left, right, focus;
  for (const card of cards) {
    if (card.x <= 0 && (!left || card.x > left.x)) left = card;
    if (card.x > 0 && (!right || card.x < right.x)) right = card;
    if (card.lift > 0.04 && (!focus || card.lift > focus.lift)) focus = card;
  }
  left ??= right;
  if (!left) return; // 画面上没有卡片，保持原样
  right ??= left;
  const progress = left === right ? 0 : clamp(-left.x / Math.max(1, right.x - left.x));
  const focusAmount = focus ? smooth((focus.lift - 0.04) / 0.93) : 0;
  const leftMap = inkOf(left.photo), rightMap = inkOf(right.photo), focusMap = focusAmount ? inkOf(focus.photo) : null;
  const slide = (card) => 4.4 * motion * clamp(card.x / 95, -1, 1);
  const leftSlide = slide(left), rightSlide = slide(right), focusSlide = focus ? 0.4 * slide(focus) : 0;
  const follow = instant ? 1 : -Math.expm1(-(0.45 * clampedDt + 0.55 * dt) / 0.125);

  for (const cell of cells) {
    const { u, v } = cell, give = 0.84 + 0.24 * cell.mask;
    let ink;
    if (progress <= 0.13 || progress >= 0.87) {
      ink = progress < 0.5 ? sample(leftMap, u - leftSlide * give, v) : sample(rightMap, u - rightSlide * give, v);
    } else {
      const a = sample(leftMap, u - leftSlide * give, v), b = sample(rightMap, u - rightSlide * give, v);
      const mix = smooth((progress - 0.275 - motion * (0.13 * (0.5 - u / 71) + 0.085 * (a - b))) / 0.45);
      ink = Math.sqrt((1 - mix) * a * a + mix * b * b) + 0.34 * motion * mix * (1 - mix) * Math.abs(b - a);
    }
    if (focusMap) {
      const f = sample(focusMap, u - focusSlide * give, v);
      ink = Math.sqrt(ink * ink * (1 - focusAmount) + f * f * focusAmount);
    }
    cell.ink += (ink - cell.ink) * follow;
  }
}

/** 沿墨量梯度画冷/暖光点，形成流动的轮廓光 */
function drawHalos(painter, cells, { light, cell, clock, halo }) {
  const strength = 0.016 * halo * (light ? 0.4 : 1);
  const radius = clamp(1.55 * cell, 7, 13);
  const offset = Math.min(3.8, 0.52 * cell);
  for (const c of cells) c.blurX = (c.left.ink + 2 * c.ink + c.right.ink) * 0.25;
  for (const c of cells) c.luma = (c.above.blurX + 2 * c.blurX + c.below.blurX) * 0.25;
  for (const c of cells) {
    const gx = c.right.luma - c.left.luma, gy = c.below.luma - c.above.luma;
    const square = gx * gx + gy * gy;
    if (square < 0.01 || c.mask < 0.06) continue;
    const slope = Math.sqrt(square);
    const edge = smooth((slope - 0.1) / 0.417) * c.mask * c.mask;
    if (edge < 0.015) continue;
    const nx = gx / slope, ny = gy / slope;
    const phase = 0.086 * c.u + 0.119 * c.v + 2.4 * c.luma + clock;
    const wave = 0.5 + 0.5 * Math.sin(4.7 * c.luma + 1.94 * nx + 1.6 * ny + 1.25 * Math.sin(phase) + 0.74 * clock);
    const warmth = smooth((0.14 + 0.55 * c.luma + 0.09 * wave + 0.25 * edge + 0.105 * Math.sin(phase) - 0.47) / 0.32) * smooth((wave - 0.27) / 0.51);
    const alpha = strength * edge;
    painter.sprite(HALOS, 0, 0, HALO, c.x - nx * offset - radius, c.y - ny * offset - radius, 2 * radius,
      clamp(alpha * (0.47 + 0.37 * wave) * (1 - 0.58 * warmth)));
    if (warmth > 0.02) {
      const r = 0.78 * radius;
      painter.sprite(HALOS, HALO, 0, HALO, c.x + nx * offset - r, c.y + ny * offset - r, 2 * r, clamp(alpha * warmth * (light ? 1.7 : 1.3)));
    }
  }
}

function drawGlyphs(painter, cells, count, cell) {
  const last = count - 1;
  for (const { x, y, ink, mask } of cells) {
    const tone = (ink - 0.055 * smooth((ink - 0.74) / 0.26)) * mask;
    const alpha = 0.086 * mask + tone * (0.61 + 0.47 * tone);
    if (alpha < 0.018) continue;
    const index = Math.round(BLENDS * clamp((last + 0.65) * ink - 0.5, 0, last));
    painter.sprite(GLYPHS, Math.floor(index / BLENDS) * GLYPH, (index % BLENDS) * GLYPH, GLYPH, x - 0.5 * cell, y - 0.5 * cell, cell, clamp(alpha));
  }
}

/** 背景层：用 4px 字符重绘当前正上方的照片，远看像点阵 */
export function createAsciiLayer(canvas, atlas, config, requestDraw) {
  const painter = createSpritePainter(canvas, config.ascii.renderer, requestDraw);
  const inkMaps = new Map(), sheets = new Map();
  const inkOf = (photo) => {
    if (!inkMaps.has(photo)) inkMaps.set(photo, createInkMap(atlas, photo));
    return inkMaps.get(photo);
  };
  let cells = [], layoutKey = '', haloClock = 0;

  /** @param frame { stage, cards, dt, fade, light, still, copyTop }，cards 的 x 以舞台中线为原点 */
  function draw({ stage, cards, dt, fade, light, still, copyTop }) {
    const width = Math.min(stage.width, MAX_WIDTH), { height } = stage;
    const ratio = Math.min(Math.min(2, devicePixelRatio || 1) * stage.zoom, (2 * MAX_WIDTH) / width);
    const w = Math.ceil(width * ratio), h = Math.ceil(height * ratio);
    const { canvas } = painter; // 可能已换成备用画布
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = px(width);
    }
    canvas.style.opacity = clamp((light ? config.ascii.strength.light * 0.352 : config.ascii.strength.dark * 0.465) * 1.34 * fade).toFixed(4);

    const cell = config.ascii.cell * (width < 600 ? 0.78 : 1);
    const key = [width, height, w, h, copyTop, light, still, cell, config.ascii.zoom, config.ascii.spread].join('/');
    const rebuilt = key !== layoutKey;
    if (rebuilt) {
      layoutKey = key;
      cells = createGrid(width, height, copyTop, cell, config.ascii.zoom, config.ascii.spread);
    }
    const sheetKey = `${light} ${config.ascii.glyphs}`;
    if (!sheets.has(sheetKey)) sheets.set(sheetKey, [createGlyphSheet([...config.ascii.glyphs], light), createHaloSprites(light)]);
    const images = sheets.get(sheetKey);

    const clampedDt = clamp(dt, 0, 0.08);
    updateInk(cells, cards, inkOf, { dt, clampedDt, instant: rebuilt || still, motion: config.ascii.motion });
    if (!still) haloClock += clampedDt * config.ascii.haloFlow;
    painter.begin({ w, h, ratio, originX: 0.5 * width, images });
    drawHalos(painter, cells, { light, cell, clock: haloClock, halo: config.ascii.halo });
    drawGlyphs(painter, cells, images[GLYPHS].width / GLYPH, cell);
    painter.end();
  }
  return { draw, get canvas() { return painter.canvas; }, destroy: () => painter.destroy() };
}
