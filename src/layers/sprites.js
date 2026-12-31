import { SPRITE_FRAGMENT, SPRITE_VERTEX } from '../shaders/sprite.glsl.js';
import { createProgram, releaseContext } from './gl.js';

/*
 * 从几张贴图里取许多小方块画到画布上。两种实现接口相同：
 *   begin({ w, h, ratio, originX, images })   画布像素尺寸、CSS px 倍率、x 原点（CSS px）、贴图画布数组
 *   sprite(image, sx, sy, sourceSize, x, y, size, alpha)   image 是 images 的下标
 *   end()
 */

const FLOATS = 8; // 每个方块：x, y, size, alpha, sx, sy, sourceSize, 补齐

/** GPU：攒成一批，一次实例化绘制 */
function createGpuPainter(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true,
    failIfMajorPerformanceCaveat: true, // 没有硬件加速时宁可用 Canvas 2D
  });
  if (!gl) throw new Error('WebGL2 unavailable');
  const program = createProgram(gl, SPRITE_VERTEX, SPRITE_FRAGMENT);
  program.use();
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  for (const at of [0, 1]) {
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 4, gl.FLOAT, false, FLOATS * 4, at * 16);
    gl.vertexAttribDivisor(at, 1);
  }

  /** 各贴图上下排进同一张纹理，一次绘制即可用到全部；tops 是每张的纵坐标 */
  const sheets = new Map();
  function useSheet(images) {
    const known = sheets.get(images);
    if (known) {
      gl.bindTexture(gl.TEXTURE_2D, known.texture);
      return known;
    }
    const texture = gl.createTexture(), tops = [];
    let height = 0;
    for (const image of images) { tops.push(height); height += image.height; }
    const sheet = { texture, tops, size: [Math.max(...images.map((image) => image.width)), height] };
    sheets.set(images, sheet);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, ...sheet.size);
    images.forEach((image, i) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, tops[i], gl.RGBA, gl.UNSIGNED_BYTE, image));
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    return sheet;
  }

  let batch = new Float32Array(4096 * FLOATS), count = 0, tops;
  return {
    begin({ w, h, ratio, originX, images }) {
      count = 0;
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const sheet = useSheet(images);
      tops = sheet.tops;
      program.set({ uViewport: [w / ratio, h / ratio], uOriginX: originX, uSheetSize: sheet.size, uSheet: 0 });
    },
    sprite(image, sx, sy, sourceSize, x, y, size, alpha) {
      let i = count++ * FLOATS;
      if (i === batch.length) {
        const larger = new Float32Array(batch.length * 2);
        larger.set(batch);
        batch = larger;
      }
      batch[i++] = x; batch[i++] = y; batch[i++] = size; batch[i++] = alpha;
      batch[i++] = sx; batch[i++] = tops[image] + sy; batch[i] = sourceSize;
    },
    end() {
      if (!count) return;
      gl.bufferData(gl.ARRAY_BUFFER, batch.subarray(0, count * FLOATS), gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    },
    destroy: () => releaseContext(gl),
  };
}

/** 备用：Canvas 2D 逐个绘制 */
function createCanvasPainter(canvas) {
  const ctx = canvas.getContext('2d');
  let sources;
  return {
    begin({ w, h, ratio, originX, images }) {
      sources = images;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(ratio, 0, 0, ratio, originX * ratio, 0);
    },
    sprite(image, sx, sy, sourceSize, x, y, size, alpha) {
      ctx.globalAlpha = alpha;
      ctx.drawImage(sources[image], sx, sy, sourceSize, sourceSize, x, y, size, size);
    },
    end() { ctx.globalAlpha = 1; },
    destroy() {},
  };
}

/**
 * 优先用 GPU；创建失败或运行中丢失上下文时换成 Canvas 2D。
 * 一块画布只能有一种上下文，因此切换时会用新画布替换旧的，请始终通过 .canvas 访问。
 * @param renderer 'auto' | '2d'
 * @param requestDraw 中途切换后画布是空的，用它请求重画（静止画面不会自己重画）
 */
export function createSpritePainter(initialCanvas, renderer, requestDraw) {
  let canvas = initialCanvas, painter, destroyed = false;

  function fallBack(reason) {
    if (reason) console.warn('hero: 字符画改用 Canvas 2D：', reason);
    const fresh = canvas.cloneNode();
    canvas.replaceWith(fresh);
    canvas = fresh;
    painter = createCanvasPainter(canvas);
  }

  if (renderer === '2d') painter = createCanvasPainter(canvas);
  else {
    try {
      painter = createGpuPainter(canvas);
      canvas.addEventListener('webglcontextlost', () => { 
        if (destroyed) return;
        fallBack('WebGL 上下文丢失');
        requestDraw();
      }, { once: true });
    } catch (error) { fallBack(error.message); }
  }

  return {
    get canvas() { return canvas; },
    begin: (frame) => painter.begin(frame),
    sprite: (...args) => painter.sprite(...args),
    end: () => painter.end(),
    destroy() { destroyed = true; painter.destroy(); },
  };
}
