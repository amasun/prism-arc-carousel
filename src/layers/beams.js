import { COLUMNS, framePhoto } from '../atlas.js';
import { smooth } from '../math.js';
import { BEAM_FRAGMENT, BEAM_VERTEX, MAX_BEAMS } from '../shaders/beam.glsl.js';
import { lightSourceX } from './cards.js';
import { createProgram, releaseContext } from './gl.js';

/** 固定种子的 128x128 白噪声 */
function createNoise() {
  const bytes = new Uint8Array(128 * 128 * 4);
  let state = 3901;
  for (let i = 0; i < bytes.length; i++) {
    state = (Math.imul(1664525, state) + 0x3c6ef35f) >>> 0;
    bytes[i] = state >>> 24;
  }
  return bytes;
}

/** 每张照片的平均亮度：越亮的卡片光束越强 */
function measureLuma({ canvas: source, rows }) {
  const canvas = Object.assign(document.createElement('canvas'), { width: COLUMNS, height: rows });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, COLUMNS, rows);
  const { data } = ctx.getImageData(0, 0, COLUMNS, rows);
  return Array.from({ length: COLUMNS * rows }, (_, i) => (0.21 * data[4 * i] + 0.72 * data[4 * i + 1] + 0.07 * data[4 * i + 2]) / 255);
}

/**
 * 每张照片的主色，供光束染色。按鲜艳程度加权，避免平均成灰色；
 * 再统一提亮，使染色主要改变色相而不是光束强弱。黑白照片得到近似白色。
 */
function measureTints({ canvas: source, rows }) {
  const N = 16;
  const canvas = Object.assign(document.createElement('canvas'), { width: COLUMNS * N, height: rows * N });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return Array.from({ length: COLUMNS * rows }, (_, tile) => {
    const { data } = ctx.getImageData((tile % COLUMNS) * N, Math.floor(tile / COLUMNS) * N, N, N);
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const rgb = [data[i], data[i + 1], data[i + 2]];
      const chroma = (Math.max(...rgb) - Math.min(...rgb)) / 255;
      const weight = 0.02 + chroma * chroma;
      rgb.forEach((v, k) => { sum[k] += v * weight; });
    }
    const peak = Math.max(...sum, 1e-6);
    const color = sum.map((v) => v / peak);
    const luminance = 0.213 * color[0] + 0.715 * color[1] + 0.072 * color[2];
    const gain = Math.min(1.7, 1 / Math.sqrt(luminance));
    return color.map((v) => v * gain);
  });
}

/** 缩小的图集，供光束沿卡片边缘取色 */
function createEdgeTexture(gl, { canvas: source, rows }) {
  const N = 64;
  const canvas = Object.assign(document.createElement('canvas'), { width: COLUMNS * N, height: rows * N });
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
}

/** 光束层：加色混合，所有光束一次实例化绘制 */
export function createBeamsLayer(canvas, atlas, config) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true });
  if (!gl) throw new Error('WebGL2 unavailable');
  const program = createProgram(gl, BEAM_VERTEX, BEAM_FRAGMENT);
  program.use();
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, createNoise());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  createEdgeTexture(gl, atlas);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(0, 0, 0, 0);

  const luma = measureLuma(atlas), tints = measureTints(atlas);
  const geometry = new Float32Array(MAX_BEAMS * 4);
  const optics = new Float32Array(MAX_BEAMS * 4);
  const hover = new Float32Array(MAX_BEAMS * 4);
  const tint = new Float32Array(MAX_BEAMS * 3);
  const facing = new Float32Array(MAX_BEAMS * 4);
  const crop = new Float32Array(MAX_BEAMS * 4);

  /** @param frame { stage, targets, time, fade, light, buttonHover, lean, copy } */
  function draw({ stage, targets, time, fade, light, buttonHover, lean, copy }) {
    const scale = Math.min(Math.min(1, devicePixelRatio || 1) * stage.zoom, 1500 / stage.width); // 光很柔，1x 足够
    const w = Math.round(stage.width * scale), h = Math.round(stage.height * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);

    let count = 0;
    for (const card of targets) {
      if (card.fade < 0.005 || count >= MAX_BEAMS) continue;
      tint.set(tints[card.photo.tile], 3 * count);
      const i = 4 * count++;
      const dy = card.y - stage.buttonY;
      const sourceX = lightSourceX(card.x, Math.hypot(card.x, dy), stage.width, config);
      const dx = card.x - sourceX;
      const length = Math.max(1, Math.hypot(dx, dy));
      const cos = Math.cos(card.angle), sin = Math.sin(card.angle);
      const along = (cos * dx + sin * dy) / length, across = (-sin * dx + cos * dy) / length;
      const lift = smooth(card.lift);
      geometry.set([card.x, dy, sourceX, 0.47 * Math.hypot(card.w * across, card.h * along)], i);
      optics.set([length, card.fade * (0.81 + 0.29 * luma[card.photo.tile] + 0.47 * card.lift), 2.39996 * card.photo.tile + 0.45,
        0.5 * Math.hypot(card.w * along, card.h * across)], i);
      hover.set([lift * config.hover.beamWidth, lift * config.hover.beamChroma, config.beam.split + (config.hover.beamSplit - config.beam.split) * lift, card.flowOffset], i);
      facing.set([along, across, 0.5 * card.w, 0.5 * card.h], i);
      const { tile } = card.photo, frame = framePhoto(card.photo, card.w, card.h, 0, 0, 0);
      const unitX = 1 / COLUMNS / frame.size, unitY = 1 / atlas.rows / frame.size; // 卡片 px -> 图集 uv
      crop.set([(tile % COLUMNS) / COLUMNS + (frame.x + 0.5 * card.w) * unitX,
        Math.floor(tile / COLUMNS) / atlas.rows + (frame.y + 0.5 * card.h) * unitY, unitX, unitY], i);
    }
    if (!count) return;

    program.set({
      uGeometry: geometry, uOptics: optics, uHover: hover, uTint: tint, uFacing: facing, uCrop: crop,
      uViewport: [stage.width, stage.height],
      uSourceY: stage.buttonY,
      uTime: time,
      uStrength: config.beam.strength * fade,
      uLightTheme: light,
      uButtonHover: buttonHover,
      uLean: 0.065 * lean,
      uWidth: config.beam.width,
      uTurn: config.beam.turn,
      uSplit: config.beam.split,
      uSoftness: config.beam.softness,
      uSaturation: config.beam.saturation,
      uTintAmount: config.beam.tint,
      uTintDetail: config.beam.tintDetail,
      uClearance: config.beam.clearance,
      uPulse: config.beam.pulse,
      uButton: [Math.min(0.39 * stage.width, 0.5 * config.button.width), 0.5 * config.button.height, config.button.radius],
      uCopy: [copy.top + 0.49 * copy.height, Math.min(0.46 * stage.width, 222), 0.94 * copy.height],
      uNoise: 0,
      uPhotos: 1,
    });
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  return { draw, destroy: () => releaseContext(gl) };
}
