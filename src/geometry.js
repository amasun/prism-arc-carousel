import { RAD, clamp } from './math.js';

/** 以圆心为原点的圆弧轨道；位置 s 是从顶点起算的弧长，右侧为正 */
export function createArc(radius, visibleHeight) {
  return {
    /** 可见部分的半弧长 */
    end: radius * Math.min(0.57 * Math.PI, Math.acos(clamp(1 - visibleHeight / radius, -1, 1))),
    at(s) {
      const angle = s / radius;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      return { x: radius * sin, y: -radius * cos, cos, sin };
    },
  };
}

/** 页面坐标 -> 卡片局部坐标，卡片边缘为 ±1 */
export function toCardSpace(card, x, y) {
  const angle = card.angle * RAD;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = x - card.x, dy = y - card.y;
  return {
    x: (dx * cos + dy * sin) / (0.5 * card.w * card.zoom),
    y: (dy * cos - dx * sin) / (0.5 * card.h * card.zoom),
  };
}

/** 两个旋转圆角矩形的间距；重叠时为负 */
export function roundedRectGap(a, b, sizeA, sizeB, radius) {
  const dx = b.x - a.x, dy = b.y - a.y;
  // 中心连线分别投影到 A、B 的坐标系
  const ax = dx * a.cos + dy * a.sin, ay = dy * a.cos - dx * a.sin;
  const cos = a.cos * b.cos + a.sin * b.sin, sin = a.cos * b.sin - a.sin * b.cos;
  const bx = ax * cos + ay * sin, by = ay * cos - ax * sin;
  // 去掉圆角后的内核半尺寸
  const aw = sizeA.w / 2 - radius, ah = sizeA.h / 2 - radius;
  const bw = sizeB.w / 2 - radius, bh = sizeB.h / 2 - radius;
  const c = Math.abs(cos), s = Math.abs(sin);
  const separation = Math.max( // 分离轴
    Math.abs(ax) - aw - c * bw - s * bh, Math.abs(ay) - ah - s * bw - c * bh,
    Math.abs(bx) - bw - c * aw - s * ah, Math.abs(by) - bh - s * aw - c * ah);
  if (separation <= 0) return separation - 2 * radius;

  let nearest = Infinity;
  for (const i of [-1, 1]) for (const j of [-1, 1]) {
    const px = Math.max(0, Math.abs(ax + cos * i * bw - sin * j * bh) - aw);
    const py = Math.max(0, Math.abs(ay + sin * i * bw + cos * j * bh) - ah);
    const qx = Math.max(0, Math.abs(bx - cos * i * aw - sin * j * ah) - bw);
    const qy = Math.max(0, Math.abs(by + sin * i * aw - cos * j * ah) - bh);
    nearest = Math.min(nearest, px * px + py * py, qx * qx + qy * qy);
  }
  return Math.sqrt(nearest) - 2 * radius;
}
