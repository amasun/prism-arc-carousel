import { createCard } from './card.js';
import { computeCards } from './layout.js';
import { approach, clamp, wrap } from './math.js';
import { poseCard } from './pose.js';
import { createTrack } from './track.js';

/**
 * 转盘：每帧把传送带位置换算成每张卡片的姿态。
 * photos 是照片的出场顺序，循环使用。update() 返回 poses（交给卡片层）和 targets（交给光束与字符画层）。
 */
export function createCarousel(surface, config, { onChange }) {
  const cards = [];
  const wheel = { zoom: 1, width: 1, height: 1, radius: 1, centerY: 0, baseY: 0, pitch: 1 };
  let still = false;
  const track = createTrack(surface, wheel, config, {
    onTap: (index) => { if (!still) cards[index].tapVelocity = -1.56; },
    onReducedMove: () => { if (still) onChange(); },
  });

  let stage, photos, roll, span = 0;
  let halfSpan = 1, edgeSqueeze = 0;
  let introPending = true, introTime = 0, introEnd = 0, hurried = false;
  let direction = 1;            // 转动方向，平滑后的 -1..1
  let heatClock = 0;
  let lastPosition = 0, placedAt = NaN;
  const lastPointer = { x: NaN, y: NaN };

  function placeCards() {
    for (const card of cards) card.s = wrap(card.at - track.position + 0.5 * span, span) - 0.5 * span;
  }

  function resize(nextStage, nextPhotos = photos) {
    // 记住当前位置落在哪张卡片之后，重新布局后复位
    let anchor = 1, fraction = 0;
    if (span) {
      const at = wrap(track.position, span);
      for (anchor = cards.length - 1; anchor > 0 && cards[anchor].at > at;) anchor--;
      fraction = (at - cards[anchor].at) / ((cards[anchor + 1]?.at ?? span) - cards[anchor].at);
    }
    const first = span === 0;
    stage = nextStage;
    photos = nextPhotos;
    const { scale, gap, radius, centerY, fadeStart, arc } = stage;
    const { sizes, pitches, roll: nextRoll } = computeCards(stage, photos, config.ring);
    roll = nextRoll;

    // 照片整组重复，直到铺满可见弧长还有富余
    const setLength = pitches.reduce((a, b) => a + b, 0);
    const needed = 2 * arc.end + 64 * scale + 2.6 * Math.max(...sizes.map((size) => size.w));
    const count = photos.length * Math.max(1, Math.ceil(needed / (0.84 * setLength)));
    cards.length = Math.min(cards.length, count);
    while (cards.length < count) cards.push(createCard(cards.length));
    span = 0;
    for (const card of cards) {
      card.photo = photos[card.index % photos.length];
      Object.assign(card, sizes[card.index % photos.length]);
      card.at = span;
      span += pitches[card.index % pitches.length];
    }
    const pitch = span / count;
    Object.assign(wheel, { zoom: stage.zoom, width: stage.width, height: stage.height, radius, centerY, baseY: stage.baseY, pitch });
    track.position = first ? cards[1].at - 27 * scale : cards[anchor % count].at + fraction * pitches[anchor % pitches.length];
    lastPosition = track.position;
    placedAt = NaN;

    // 左右成对：一张在左端散尽时，对应的一张恰好在右端开始凝聚，画面中的卡片数恒定
    const reach = radius * Math.acos(clamp((centerY - fadeStart - 10 * scale) / radius, -1, 1));
    const overlap = Math.min(0.62 * pitch, 1.6 * gap, 0.24 * reach);
    const visible = clamp(Math.floor(((reach + Math.max(overlap, 4 * scale)) * 2) / pitch), 1, count - 1);
    const half = pitch * visible * 0.5;
    halfSpan = Math.max(1, half);
    edgeSqueeze = clamp(half - reach + 26 * scale, 0, Math.min(0.195 * half, 1.6 * gap));
    cards.forEach((card, i) => {
      const partner = cards[(i + visible) % count];
      partner.right = 0.5 * wrap(partner.at - card.at, span);
      card.left = partner.right;
    });
  }

  /** 入场：可见卡片从略靠圆心处，由左到右依次展开成扇形 */
  function startIntro() {
    placeCards();
    const visible = cards.filter((card) => card.s >= -card.left && card.s < card.right).sort((a, b) => a.s - b.s);
    const n = visible.length;
    if (n && !still) { // 让这一组居中
      track.position += (visible[(n - 1) >> 1].s + visible[n >> 1].s) * 0.5;
      placeCards();
    }
    lastPosition = placedAt = track.position;
    introEnd = config.intro.duration + Math.max(0, n - 1) * config.intro.stagger;
    const { scale, radius } = stage;
    const middle = (n - 1) * 0.5;
    visible.forEach((card, i) => {
      const side = (0.68 * (i - middle)) / Math.max(1, middle);
      const up = Math.sqrt(1 - side * side);
      const distance = Math.min(config.intro.distance * scale, 0.42 * radius);
      const x = distance * side, y = radius - distance * up;
      card.delay = i * config.intro.stagger;
      card.intro = {
        arc: radius * Math.atan2(x, y),
        inset: radius - Math.hypot(x, y),
        tilt: Math.min(1, distance / (48 * scale)),
        fan: { x: side * roll.cos - up * roll.sin, y: -up * roll.cos - side * roll.sin },
      };
    });
  }

  /** @param exit 散场进度 0..1，未散场为 null */
  function update(frameDt, { exit = null } = {}) {
    const leaving = exit !== null;
    const dt = leaving ? 0 : frameDt;
    if (introPending) {
      introPending = false;
      startIntro();
    } else if (introTime < introEnd + 0.3) {
      introTime += dt * (hurried ? Math.max(5, (introEnd + 0.3) / 0.22) : 1); // 用户提前转动时快进
    }
    if (still) introTime = introEnd + 0.3;
    if (!leaving) track.advance(dt, still);

    const { pointer, parallax } = track;
    const velocity = { x: (pointer.x - lastPointer.x) / Math.max(0.006, dt), y: (pointer.y - lastPointer.y) / Math.max(0.006, dt) };
    const speed = Math.hypot(velocity.x, velocity.y);
    const swiping = dt > 0 && !still && speed > 4 && speed < 8000;
    const swipe = swiping ? (8 * stage.scale * Math.tanh(speed / 660)) / speed : 0;
    Object.assign(lastPointer, pointer);

    const moved = track.position - lastPosition;
    if (track.position !== placedAt) {
      placeCards();
      placedAt = track.position;
    }
    lastPosition = track.position;
    if (Math.abs(moved) > 70 * dt + 0.1) hurried = true;
    if (Math.abs(moved) > 0.001) direction += (Math.sign(moved) - direction) * (1 - Math.exp(-18 * dt));

    const rate = 1000 / config.hover.time;
    const heat = leaving ? 0 : config.heat.amount;
    if (heat && !still) heatClock += dt * config.heat.flow;
    const frame = { // 所有卡片共享，见 pose.js
      config, stage, roll, dt, exit, still, swipe, velocity, pointer, parallax, rate, heat, heatClock,
      introTime, direction, halfSpan, edgeSqueeze,
      hovered: track.hovered,
      pitch: wheel.pitch,
      pull: still ? 0 : clamp(config.dissolve.pull, 0, 1.4),
      band: clamp(20 * config.dissolve.bandTime * config.dissolve.zone * 0.01 * stage.scale, 6 * stage.scale, 0.64 * wheel.pitch),
      attack: still ? 1 : approach(dt, rate * 2.22),
    };

    const results = cards.map((card) => poseCard(card, frame));
    const collect = (key) => results.map((result) => result[key]).filter(Boolean);
    track.setTargets(collect('hit'));
    return { poses: collect('pose'), targets: collect('target'), lean: parallax.x };
  }

  return {
    resize, update,
    setStill(value) { still = value; },
    step: (dir) => track.step(dir, still),
    destroy: () => track.destroy(),
  };
}
