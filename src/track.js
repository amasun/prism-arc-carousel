import { toCardSpace } from './geometry.js';
import { approach, clamp } from './math.js';

/**
 * 传送带：维护转盘位置 position（自转 + 方向键步进）与指针状态。
 * wheel 由 carousel 在布局变化时更新：{ zoom, width, height, radius, centerY, baseY, pitch }
 */
export function createTrack(surface, wheel, config, { onTap, onReducedMove }) {
  const abort = new AbortController();
  const listen = (type, handler) => surface.addEventListener(type, handler, { signal: abort.signal });

  const track = {
    position: 0,
    pointer: { x: -1, y: -1 },   // 舞台坐标
    parallax: { x: 0, y: 0 },    // 平滑后的指针方位，-1..1
    hovered: -1,
  };
  let targets = [];              // 上一帧可点击的卡片，按绘制顺序
  let x = 0, y = 0, inside = false, candidate = -1, aim = { x: 0, y: 0 };
  let press = null;              // { id, x, y, card, moved }
  let pendingStep = 0, hoverPause = 0;

  function hitTest() {
    if (candidate !== -1 && !press) { // 已悬停的卡片判定稍宽，避免边缘抖动
      const current = targets.find((t) => t.index === candidate);
      if (current) {
        const p = toCardSpace(current, x, y);
        if (Math.abs(p.x) <= 1.06 && p.y >= -1.04 && p.y < 1.18) return candidate;
      }
    }
    for (let i = targets.length - 1; i >= 0; i--) {
      const p = toCardSpace(targets[i], x, y);
      if (Math.abs(p.x) <= 1.02 && Math.abs(p.y) <= 1.02) return targets[i].index;
    }
    return -1;
  }

  function locate(event) {
    const box = surface.getBoundingClientRect();
    x = (event.clientX - box.left) / wheel.zoom;
    y = (event.clientY - box.top) / wheel.zoom;
    const { width, height } = wheel;
    inside = x >= 0 && x < width && y >= 0 && y < height;
    const dx = (x - width / 2) / wheel.radius, dy = y - wheel.centerY;
    const distance = Math.hypot(dx, dy / wheel.radius);
    const onRing = distance > 0.68 && distance < 1.28 && y < wheel.baseY + 8;
    candidate = inside ? hitTest() : -1;
    const active = inside && (onRing || candidate >= 0);
    aim = active
      ? { x: clamp(dx, -1, 1), y: clamp((dy + 0.64 * wheel.radius) / (0.63 * wheel.radius), -1, 1) }
      : { x: 0, y: 0 };
    return active;
  }

  function release() {
    inside = false;
    candidate = -1;
    aim = { x: 0, y: 0 };
    press = null;
  }

  listen('pointerdown', (e) => {
    if (e.isPrimary && e.button === 0 && !press && locate(e)) press = { id: e.pointerId, x, y, card: candidate, moved: false };
  });
  listen('pointermove', (e) => {
    if (!e.isPrimary) return;
    locate(e);
    if (press?.id === e.pointerId) press.moved ||= Math.hypot(x - press.x, y - press.y) > 4;
    else onReducedMove();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(type, (e) => {
    if (press?.id !== e.pointerId) return;
    const { card, moved, x: startX, y: startY } = press;
    press = null;
    if (e.type === 'pointerup' && !moved && card >= 0) {
      const box = surface.getBoundingClientRect();
      if (Math.hypot((e.clientX - box.left) / wheel.zoom - startX, (e.clientY - box.top) / wheel.zoom - startY) < 5) onTap(card);
    }
    if (e.pointerType === 'touch' || e.type !== 'pointerup') release();
    else locate(e);
  });
  listen('pointerleave', release);

  return Object.assign(track, {
    /** 方向键：前进或后退一张 */
    step(direction, still) {
      candidate = -1;
      hoverPause = 0.35;
      if (still) {
        track.position += wheel.pitch * direction;
        pendingStep = 0;
      } else pendingStep += direction * wheel.pitch;
    },
    advance(dt, still) {
      hoverPause = Math.max(0, hoverPause - dt);
      if (!still) {
        const move = pendingStep * approach(dt, 11);
        pendingStep -= move;
        if (Math.abs(pendingStep) < 0.01) pendingStep = 0;
        track.position += config.ring.pace * dt + move;
      }
      const steady = !hoverPause && !pendingStep; // 转动较快时不触发悬停
      if (inside && steady) candidate = hitTest();
      const follow = still ? 1 : 1 - Math.exp((-2700 * dt) / config.hover.time);
      track.parallax.x += (aim.x - track.parallax.x) * follow;
      track.parallax.y += (aim.y - track.parallax.y) * follow;
      track.pointer = { x, y };
      track.hovered = steady ? candidate : -1;
    },
    setTargets(next) { targets = next; },
    destroy: () => abort.abort(),
  });
}
