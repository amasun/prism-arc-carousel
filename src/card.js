import { approach, clamp, smooth } from './math.js';

/** 相邻卡片处于不同深度，影响虚化与视差 */
const DEPTHS = [0.73, 1, 0.63, 0.88];

/** 悬停相关的状态，卡片离场时整体清零 */
export const restPose = () => ({
  lift: 0, tap: 0, tapVelocity: 0,
  nudge: { x: 0, y: 0, vx: 0, vy: 0 },
  trail: { x: 0, y: 0 },
});

/** 一张卡片跨帧保留的状态；每帧的姿态由 pose.js 从中算出 */
export const createCard = (index) => ({
  index,
  photo: null, w: 0, h: 0, // 由 carousel 在布局时填入
  depth: DEPTHS[index % DEPTHS.length],
  at: 0, s: 0,             // 在传送带上的固定位置 / 当前弧长
  left: 0, right: 0,       // 从该弧长起开始溶解
  delay: -1,               // 入场延迟；-1 = 不参与入场
  intro: { arc: 0, inset: 0, tilt: 0, fan: { x: 0, y: -1 } },
  tilt: { x: 0, y: 0 },    // 悬停时朝指针倾斜，-1..1
  tip: { x: 0, y: 0 },     // 指针在卡片上的位置，px
  flowOffset: 0,           // 悬停使对应光束流动更快，此处累计时间差
  ...restPose(),
});

/** 弹簧，按 1/140 s 子步积分 */
function springTo(state, x, y, dt, hoverTime) {
  const steps = Math.ceil(140 * dt), h = dt / steps;
  const k = clamp(4400 / hoverTime, 6, 15);
  for (let i = 0; i < steps; i++) {
    state.vx += ((x - state.x) * k * k - 1.87 * state.vx * k) * h;
    state.vy += ((y - state.y) * k * k - 1.87 * state.vy * k) * h;
    state.x += state.vx * h;
    state.y += state.vy * h;
  }
}

/** 点击回弹：阻尼振子的解析解 */
export function stepTap(card, dt, still) {
  if (!card.tapVelocity && !card.tap) return;
  const cos = Math.cos(18 * dt), sin = Math.sin(18 * dt), decay = Math.exp(-10.5 * dt);
  const x = card.tap, v = (card.tapVelocity + 10.5 * x) / 18;
  card.tap = decay * (x * cos + v * sin);
  card.tapVelocity = 18 * decay * (v * cos - x * sin) - 10.5 * card.tap;
  if (still || Math.abs(card.tap) + Math.abs(card.tapVelocity) / 18 < 4e-4) card.tap = card.tapVelocity = 0;
}

/** 悬停反应：朝指针倾斜、从指针处弹开、甩动时留下拖影。local 是指针在卡片坐标系中的位置，边缘为 ±1 */
export function reactToPointer(card, frame, home, local, hovered) {
  const { dt, pointer, rate, attack, still, stage, config } = frame;
  const { w, h, nudge, trail, tip, tilt } = card;

  tilt.x += ((hovered ? clamp(local.x, -1, 1) : 0) - tilt.x) * attack;
  tilt.y += ((hovered ? clamp(local.y, -1, 1) : 0) - tilt.y) * attack;

  if (still) Object.assign(nudge, { x: 0, y: 0, vx: 0, vy: 0 });
  else { // 越靠近卡片边缘弹开得越弱
    const dx = home.x - pointer.x, dy = home.y - pointer.y;
    const reach = Math.max(Math.abs(local.x), Math.abs(local.y));
    const push = (hovered ? Math.min(2.8 * stage.scale, Math.max(0.8, config.ring.gap * stage.scale * 0.2)) * (1 - smooth((reach - 0.52) / 0.58)) : 0)
      / Math.hypot(Math.hypot(dx, dy), 18 * stage.scale);
    springTo(nudge, dx * push, dy * push, dt, config.hover.time);
  }

  const swiped = hovered && frame.swipe > 0;
  const trailFollow = approach(dt, rate * (swiped ? 5.5 : 3.3));
  trail.x += ((swiped ? frame.velocity.x * frame.swipe : 0) - trail.x) * trailFollow;
  trail.y += ((swiped ? frame.velocity.y * frame.swipe : 0) - trail.y) * trailFollow;
  if (still || Math.hypot(trail.x, trail.y) < 0.008) trail.x = trail.y = 0;

  if (hovered) {
    const follow = approach(dt, rate * 3.4);
    tip.x += (clamp(local.x, -1, 1) * w * 0.5 - tip.x) * follow;
    tip.y += (clamp(local.y, -1, 1) * h * 0.5 - tip.y) * follow;
  }
}
