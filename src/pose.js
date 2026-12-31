import { reactToPointer, restPose, stepTap } from './card.js';
import { toCardSpace } from './geometry.js';
import { RAD, approach, clamp, smooth } from './math.js';

/*
 * 一张卡片在一帧里的姿态，按顺序分步计算：
 *   edgeDissolve   在圆弧两端溶解了多少
 *   introProgress  入场进行到哪里
 *   placeOnArc     静止时应在的位置和角度
 *   exitDrift      散场时的漂移与虚化
 *   tiltAndPan     3D 倾角、照片视差
 *   dissolveFront  传给着色器的溶解前沿
 * frame 为 carousel 每帧准备的共享只读数据。
 */

/** passed：溶解带越过卡片的比例，1 = 已完全散尽 */
function edgeDissolve(card, { stage, roll, band, config }) {
  const { dissolve, ring } = config;
  const threshold = (card.s < 0 ? card.left : card.right) - dissolve.entryOffset / 100;
  const ax = ring.tilt.x * RAD, ay = ring.tilt.y * RAD;
  const extent = Math.max(0.35 * card.w, // 卡片沿轨道方向的投影长度
    Math.abs(roll.cos * Math.cos(ay)) * card.w + Math.abs(roll.cos * Math.sin(ay) * Math.sin(ax) - roll.sin * Math.cos(ax)) * card.h);
  const passed = clamp(0.5 + (Math.abs(card.s) - threshold - 0.105 * band) / (extent + band));
  return { threshold, extent, passed, amount: passed / (passed + (1 - passed) * (1 + 0.16 * (dissolve.ease - 1))) };
}

function introProgress(card, { introTime, config: { intro } }) {
  const entered = card.delay < 0 ? 1 : clamp((introTime - card.delay) / intro.duration);
  const eased = clamp((entered - 0.07) / 0.93);
  const fold = (1 - eased) ** 3 * (1 + 3 * eased); // 1 收拢 .. 0 就位
  const power = entered < 0.98 ? intro.strength : 0;
  return {
    fold, power,
    appear: smooth(entered / 0.165),
    dissolve: power > 0 ? 0.44 * fold + 0.56 * (1 - smooth(entered / 0.98)) : 0,
  };
}

/** 溶解时被轻微牵引出去；靠近两端时间距略收紧 */
function placeOnArc(card, frame, edge, intro) {
  const { stage, band, pitch, halfSpan, edgeSqueeze, pull, config } = frame;
  const { scale, radius, centerY, arc, width } = stage;
  const late = clamp((edge.amount - 0.09) / 0.91);
  const pullDistance = pull * Math.min(11 * scale, 0.29 * band, 0.09 * pitch) * late ** 3 * (10 + late * (6 * late - 15));
  const ratio = Math.abs(card.s) / halfSpan;
  const at = arc.at(card.s + Math.sign(card.s) * (pullDistance - edgeSqueeze * ratio * Math.sqrt(ratio)) - card.intro.arc * intro.fold);
  const inward = 1 - (intro.fold * card.intro.inset) / radius;
  return {
    at, inward,
    x: width / 2 + at.x * inward,
    y: centerY + at.y * inward,
    angle: (180 * Math.atan2(at.sin, at.cos)) / Math.PI + config.ring.tilt.z,
  };
}

/** 沿径向漂开、虚化、淡出；两侧的卡片稍晚 */
function exitDrift(card, { exit, stage: { scale, radius }, config }, { at, inward }, threshold) {
  if (exit === null) return { x: 0, y: 0, spin: 0, haze: 0, lod: 0, alpha: 1 };
  const delay = 0.132 * clamp(Math.abs(card.s) / Math.max(1, threshold));
  const t = clamp((exit - delay) / (1 - delay));
  const haze = smooth(t / 0.65);
  const travel = config.exit.range * scale * (0.7 * smooth(t) + 0.3 * t * t);
  const bend = 0.49 * at.sin;
  const outward = travel * Math.sqrt(1 - bend * bend), sideways = travel * bend;
  return {
    haze,
    x: at.sin * outward + at.cos * sideways,
    y: -at.cos * outward + at.sin * sideways,
    spin: (180 * Math.atan2(sideways, radius * inward + outward)) / Math.PI,
    lod: Math.log2(1 + 11.5 * haze * scale * config.exit.blur),
    alpha: 1 - smooth((t - 0.095) / 0.845),
  };
}

function tiltAndPan({ w, h, tilt, lift, depth, intro: { fan, tilt: fanTilt } }, { parallax, config: { ring } }, fold) {
  const p = ring.parallax;
  return {
    tiltX: ring.tilt.x - 4 * fold * fanTilt + (-(2.35 * tilt.y) - 1.8 * parallax.y - 1.2 * lift) * p,
    tiltY: ring.tilt.y + fan.x * fold * fanTilt * 8 + (2.6 * tilt.x + 1.75 * parallax.x) * p,
    panX: clamp((0.029 * tilt.x + parallax.x * (depth - 0.7) * 0.067) * p * w, -0.073 * w, 0.073 * w),
    panY: clamp((0.029 * tilt.y + parallax.y * (depth - 0.7) * 0.049) * p * h, -0.073 * h, 0.073 * h),
  };
}

/** 前沿方向变换到倾斜后的卡片空间，并按投影长度归一化 */
function dissolveFront({ w, h, s, intro: { fan } }, { roll, band }, edge, intro, { tiltX, tiltY }) {
  if (!(edge.amount > 0 || intro.dissolve > 0)) return null;
  const side = Math.sign(s || 1), rx = tiltX * RAD, ry = tiltY * RAD;
  const ex = side * roll.cos * Math.cos(ry);
  const ey = side * (roll.cos * Math.sin(ry) * Math.sin(rx) - roll.sin * Math.cos(rx));
  const edgeUnit = 1 / Math.max(0.001, Math.abs(ex) * w + Math.abs(ey) * h);
  const introUnit = 1 / Math.max(0.001, Math.abs(fan.x) * w + Math.abs(fan.y) * h);
  return {
    edge: edge.amount, edgeDir: [ex * edgeUnit, ey * edgeUnit],
    intro: intro.dissolve, introDir: [-fan.x * introUnit, -fan.y * introUnit],
    band: band / Math.max(1, edge.extent),
  };
}

/** 更新 card 的跨帧状态，并返回 { pose, target, hit }；不可见的部分为 null */
export function poseCard(card, frame) {
  const { dt, stage, config, rate, still } = frame;
  const { scale, width } = stage;
  const { photo, w, h, depth } = card;
  const hovered = frame.hovered === card.index;
  card.lift += (Number(hovered) - card.lift) * (hovered ? frame.attack : approach(dt, rate * 2.04));

  const edge = edgeDissolve(card, frame);
  if (edge.passed >= 1) {
    Object.assign(card, restPose());
    return { pose: null, target: null, hit: null };
  }
  stepTap(card, dt, still);
  const intro = introProgress(card, frame);
  const dissolve = Math.max(intro.dissolve, edge.amount);

  const home = placeOnArc(card, frame, edge, intro);
  const { angle } = home;
  const zoom = 1 + clamp(card.tap, -0.056, 0.011);
  const local = toCardSpace({ x: home.x, y: home.y, w, h, angle, zoom }, frame.pointer.x, frame.pointer.y);
  reactToPointer(card, frame, home, local, hovered);

  const drift = exitDrift(card, frame, home, edge.threshold);
  const x = home.x + card.nudge.x + drift.x, y = home.y + card.nudge.y + drift.y;
  const { lift } = card;
  const paperAlpha = 1 - 0.24 * config.dissolve.fade * smooth(edge.amount * edge.amount);

  const target = frame.exit === null ? {
    card, photo, lift,
    x: x - width / 2, y,
    w: w * zoom, h: h * zoom,
    angle: angle * 0.01745329,
    fade: intro.appear * paperAlpha * (1 - smooth(dissolve)) * (1 - 0.76 * smooth((y - stage.fadeStart) / (stage.fadeEnd - stage.fadeStart))),
    flowOffset: card.flowOffset,
  } : null;
  if (intro.appear === 0 || dissolve >= 1 || drift.alpha < 0.002) return { pose: null, target, hit: null };

  const lean = tiltAndPan(card, frame, intro.fold);
  const gathering = Math.sign(card.s || 1) * frame.direction; // > 0：这一侧的卡片正在凝聚
  const far = Math.max(smooth((Math.abs(card.s) / Math.max(1, edge.threshold) - 0.36) / 0.64), intro.fold);
  const recede = (1 - 0.67 * lift) * config.ring.recede * (1.26 * far + 0.18 * (1 - depth));
  const edgeSpread = config.dissolve.reach * scale;
  const introSpread = intro.power > 0 ? scale * (15 + 39 * Math.min(1.6, Math.sqrt(intro.power))) : 0;
  const theta = (angle * Math.PI) / 180, cos = Math.cos(theta), sin = Math.sin(theta);

  const pose = {
    photo, x, y, w, h, zoom, dissolve, paperAlpha, ...lean,
    front: dissolveFront(card, frame, edge, intro, lean),
    angle: angle + drift.spin,
    corner: config.ring.corner * scale,
    alpha: intro.appear * (1 - 0.195 * recede) * drift.alpha,
    focus: (10 * lift) / 24,
    blur: Math.log2(1 + 2.45 * recede),
    exitHaze: drift.haze, exitLod: drift.lod,
    // 颗粒
    spread: edgeSpread + (introSpread - edgeSpread) * smooth(1.7 * intro.dissolve),
    pull: edge.amount > intro.dissolve ? frame.pull : 0,
    settle: intro.power > 0 ? 0.5 : 0.68 * smooth(0.5 + 0.5 * gathering),
    grainSoftness: 0.5 + 0.28 * drift.haze,
    // 冷光
    heatClock: frame.heatClock,
    edgeHeat: gathering > 0 && edge.passed > 0
      ? frame.heat * smooth(gathering) * smooth(edge.passed / 0.14) * smooth((1 - edge.passed) / 0.16) : 0,
    introHeat: intro.dissolve > 0 ? frame.heat * smooth(intro.dissolve / 0.18) * smooth((1 - intro.dissolve) / 0.25) : 0,
    // 悬停拖影，换算到卡片坐标系
    streakFocus: still ? 0 : smooth(lift) * (1 - smooth(dissolve / 0.55)),
    streakMotion: [card.trail.x * cos + card.trail.y * sin, card.trail.y * cos - card.trail.x * sin],
    streakAnchor: [card.tip.x, card.tip.y],
  };
  const clickable = intro.appear * paperAlpha > 0.6 && dissolve < 0.53;
  return { pose, target, hit: clickable ? { index: card.index, x, y, w, h, angle, zoom } : null };
}
