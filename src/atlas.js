import { clamp } from './math.js';

/** 图集固定四列，行数随照片数量增长。着色器依赖这个列数 */
export const COLUMNS = 4;
const TILE_SIZE = 512;          // 卡片在 2x 屏上约 290px，整体放大后更大
const MAX_HEIGHT = 4096;        // WebGL2 设备普遍支持的贴图边长

async function loadImage(src) {
  if (typeof src !== 'string') return src; // 已是 <img>、canvas、ImageBitmap 等
  const image = new Image();
  image.crossOrigin = 'anonymous'; // 要读像素，跨域图片必须带 CORS 头
  image.src = src;
  await image.decode().catch(() => { throw new Error(`图片加载失败（跨域图片需允许 CORS）：${src.slice(0, 120)}`); });
  return image;
}

/** 居中裁成 aspect，长边占满格子；短边两侧拉伸边缘像素补满，视差平移时不露底 */
function drawPadded(ctx, image, [sx, sy, sw, sh], aspect, x, y, size) {
  const cropW = Math.min(sw, sh * aspect), cropH = cropW / aspect;
  const w = Math.round(size * Math.min(1, aspect)), h = Math.round(size / Math.max(1, aspect));
  const left = (size - w) >> 1, top = (size - h) >> 1, right = size - w - left, bottom = size - h - top;
  ctx.drawImage(image, sx + (sw - cropW) / 2, sy + (sh - cropH) / 2, cropW, cropH, x + left, y + top, w, h);
  const { canvas } = ctx;
  if (left) ctx.drawImage(canvas, x + left, y, 1, size, x, y, left, size);
  if (right) ctx.drawImage(canvas, x + left + w - 1, y, 1, size, x + left + w, y, right, size);
  if (top) ctx.drawImage(canvas, x, y + top, size, 1, x, y, size, top);
  if (bottom) ctx.drawImage(canvas, x, y + top + h - 1, size, 1, x, y + top + h, size, bottom);
}

/**
 * 加载照片并拼进一张画布，供 WebGL 贴图和字符画共用。
 * photos 的写法见 hero.d.ts；order 是出场顺序（photos 的下标），缺省按原顺序。
 * 个别照片加载失败时跳过，全部失败才报错。
 */
export async function loadAtlas(photos, order = photos.map((_, i) => i)) {
  const sources = new Map(); // 多张照片可共用一个文件
  const loaded = await Promise.allSettled(photos.map(async (entry) => {
    const photo = typeof entry === 'object' && 'src' in entry && !(entry instanceof Element) ? entry : { src: entry };
    if (!sources.has(photo.src)) sources.set(photo.src, loadImage(photo.src));
    const image = await sources.get(photo.src);
    const region = photo.region ?? [0, 0, image.naturalWidth ?? image.width, image.naturalHeight ?? image.height];
    if (!(region[2] > 0 && region[3] > 0)) throw new Error('图片没有有效尺寸');
    return { ...photo, image, region, aspect: photo.aspect ?? clamp(region[2] / region[3], 0.6, 1.8) };
  }));
  const failures = loaded.filter((result) => result.status === 'rejected');
  failures.forEach(({ reason }) => console.warn('hero:', reason.message));
  const ready = loaded.map((result) => result.value);
  const usable = ready.filter(Boolean);
  if (!usable.length) throw failures[0]?.reason ?? new Error('photos 不能为空');

  const rows = Math.ceil(usable.length / COLUMNS);
  const tileSize = Math.min(usable.every((photo) => photo.padded) ? usable[0].region[2] : TILE_SIZE, Math.floor(MAX_HEIGHT / rows));
  const canvas = Object.assign(document.createElement('canvas'), { width: COLUMNS * tileSize, height: rows * tileSize });
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  usable.forEach((photo, tile) => {
    photo.tile = tile;
    const x = (tile % COLUMNS) * tileSize, y = Math.floor(tile / COLUMNS) * tileSize;
    if (photo.padded) ctx.drawImage(photo.image, ...photo.region, x, y, tileSize, tileSize);
    else drawPadded(ctx, photo.image, photo.region, photo.aspect, x, y, tileSize);
    delete photo.image; // 之后只用图集
  });
  const sequence = order.map((i) => ready[i]).filter(Boolean);
  return { canvas, rows, tileSize, sequence: sequence.length ? sequence : usable };
}

/**
 * 卡片在图集格子里取景：格子放大到 size，卡片左上角落在 (x, y)。
 * 比卡片略大，留出视差平移的余量；photo.tight 的照片构图更满，余量更小。
 */
export function framePhoto({ tight }, w, h, panX, panY, zoom) {
  const size = Math.max(w, h) * (tight ? 1.079 + 0.04 * zoom : 1.105 + 0.05 * zoom);
  const spareX = (size - w) * 0.5;
  const spareY = (size - h) * 0.5;
  const marginX = (tight ? 0.012 : 0.037) * size;
  const marginY = (tight ? 0.012 : 0.034) * size;
  return {
    size,
    x: clamp(spareX - panX, marginX, 2 * spareX - marginX),
    y: clamp(spareY - panY, marginY, 2 * spareY - marginY),
  };
}
