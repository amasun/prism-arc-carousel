import { COLUMNS, framePhoto } from '../atlas.js';
import { RAD, clamp, smooth } from '../math.js';
import { CARD_FRAGMENT, CARD_VERTEX } from '../shaders/card.glsl.js';
import { GRAIN_FRAGMENT, GRAIN_VERTEX } from '../shaders/grain.glsl.js';
import { createProgram, releaseContext } from './gl.js';

const MAX_WIDTH = 1540;
const MAX_GRAINS = 11500; // 每张卡片

/** 光源在按钮上的水平位置：随卡片方向在按钮宽度内略微移动 */
export const lightSourceX = (x, distance, stageWidth, config) =>
  (x / Math.max(1, distance)) * Math.min(0.39 * stageWidth, 0.5 * config.button.width) * config.beam.span;

/** 卡片层：每张卡片先画照片面，再画从它脱落的颗粒 */
export function createCardsLayer(canvas, atlas, config) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, depth: false, stencil: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  const photoPass = createProgram(gl, CARD_VERTEX, CARD_FRAGMENT);
  const grainPass = createProgram(gl, GRAIN_VERTEX, GRAIN_FRAGMENT);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);

  const maxPixels = Math.min(2 * MAX_WIDTH, gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
  let stage, width = 0, height = 0, left = 0, ratio = 0, highlight = 1;
  let slowness = 0, quality = 1; // 持续掉帧时降低颗粒密度，恢复后还原

  function begin(dt, nextStage, light) {
    stage = nextStage;
    const nextWidth = Math.min(stage.width, MAX_WIDTH);
    const maxRatio = Math.min(2, Math.max(1.5, devicePixelRatio || 1)); // 每帧读取：窗口可能移到另一块屏幕
    const nextRatio = Math.min(maxRatio * stage.zoom, maxPixels / nextWidth);
    left = (stage.width - nextWidth) / 2;
    if (width !== nextWidth || height !== stage.height || ratio !== nextRatio) {
      ratio = nextRatio;
      width = nextWidth;
      height = stage.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    canvas.style.left = `${left}px`;
    if (dt > 0) {
      slowness = clamp(slowness + (dt > 0.024 ? 2 : -1), 0, 38);
      if (slowness > 29) quality = 0.57;
      if (slowness < 3) quality = 1;
    }
    highlight = light ? 0.05 : 1;
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** 光源方向（卡片空间），以及朝光一侧的柔化范围 */
  function rimToward(pose) {
    const x = pose.x - 0.5 * stage.width, down = stage.buttonY - pose.y;
    const dx = -x * (1 - (Math.min(0.39 * stage.width, 0.5 * config.button.width) * config.beam.span) / Math.max(1, Math.hypot(x, down)));
    const length = Math.max(0.01, Math.hypot(dx, down));
    const cos = Math.cos(pose.angle * RAD), sin = Math.sin(pose.angle * RAD);
    return {
      dir: [(cos * dx + sin * down) / length, (-sin * dx + cos * down) / length],
      depth: Math.min(config.rim.depth * stage.scale, 0.39 * Math.min(pose.w, pose.h)),
      reach: config.rim.reach * stage.scale,
    };
  }

  function draw(pose) {
    const { w, h, photo: { tile }, front, dissolve } = pose;
    const cz = Math.cos(pose.angle * RAD), sz = Math.sin(pose.angle * RAD);
    const cx = Math.cos(pose.tiltX * RAD), sx = Math.sin(pose.tiltX * RAD);
    const cy = Math.cos(pose.tiltY * RAD), sy = Math.sin(pose.tiltY * RAD);
    const zoom = pose.zoom;

    const frame = framePhoto(pose.photo, w, h, pose.panX, pose.panY, pose.focus);
    const uvX = 1 / COLUMNS / frame.size;
    const uvY = (uvX * atlas.canvas.width) / atlas.canvas.height;

    const cell = Math.max(0.78 * stage.scale, config.dissolve.grainSize, Math.sqrt((w * h) / (MAX_GRAINS * quality)));
    const columns = Math.ceil(w / cell);
    const rows = Math.ceil((h * columns) / w);

    const rim = rimToward(pose);
    const rimStrength = config.rim.blur * (1 - smooth(dissolve / 0.62)) * (1 - pose.exitHaze);

    const shared = {
      uViewport: [width, height],
      uPixelRatio: ratio,
      uHighlight: highlight,
      uCenter: [pose.x - left, pose.y],
      uAxisX: [zoom * cz * cy, zoom * sz * cy, -zoom * sy],
      uAxisY: [zoom * (cz * sy * sx - sz * cx), zoom * (sz * sy * sx + cz * cx), zoom * cy * sx],
      uCardSize: [w, h],
      uCorner: pose.corner,
      uPhoto: 0,
      uUvScale: [uvX, uvY],
      uUvCenter: [(tile % COLUMNS) / COLUMNS + (frame.x + 0.5 * w) * uvX, (Math.floor(tile / COLUMNS) * frame.size + frame.y + 0.5 * h) * uvY],
      uSeed: 6.17 * tile + 0.87,
      uGrainSize: config.dissolve.grainSize,
      uGrainSoftness: pose.grainSoftness,
      uBlurLod: 0.98 * pose.blur + pose.exitLod,
      uEdgeDir: front?.edgeDir ?? [0, 0],
      uEdgeProgress: front?.edge ?? 0,
      uIntroDir: front?.introDir ?? [0, 0],
      uIntroProgress: front?.intro ?? 0,
      uFrontBand: front?.band ?? 0,
      uEdgeHeat: pose.edgeHeat,
      uIntroHeat: pose.introHeat,
      uHeatClock: pose.heatClock,
    };

    photoPass.use();
    photoPass.set(shared);
    photoPass.set({
      uAlpha: pose.alpha * pose.paperAlpha,
      uDissolving: dissolve,
      uRimDir: rim.dir,
      uRimDepth: rimStrength > 0 ? rim.depth : 0,
      uRimReach: rim.reach,
      uRimStrength: rimStrength,
      uStreakFocus: pose.streakFocus * (1 - pose.exitHaze),
      uStreakStretch: 0.0044 * config.hover.streakStretch,
      uStreakBlur: 0.0032 * config.hover.streakBlur,
      uStreakMotion: pose.streakMotion,
      uStreakAnchor: pose.streakAnchor,
      uHeatGlow: config.heat.glow,
      uHeatReach: config.heat.reach,
      uCheapHeat: quality < 1,
    });
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (dissolve <= 0.001) return;
    grainPass.use();
    grainPass.set(shared);
    grainPass.set({
      uAlpha: pose.alpha,
      uColumns: columns,
      uSpread: pose.spread,
      uDepth: config.dissolve.grainDepth,
      uVariation: config.dissolve.grainVariation,
      uPull: pose.pull,
      uSaturation: config.beam.saturation,
      uSettle: pose.settle,
    });
    gl.drawArrays(gl.POINTS, 0, columns * rows);
  }

  return { begin, draw, destroy: () => releaseContext(gl) };
}
