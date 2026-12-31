import { createArc, roundedRectGap } from './geometry.js';
import { RAD, clamp, smooth } from './math.js';

/**
 * 舞台尺寸 -> 转盘半径、文案和按钮的位置。只做计算，不碰 DOM。
 * ringRatio：圆环相对文字的大小，缺省时随宽度变化（0.75 窄 .. 1 大屏）。
 */
export function computeStage({ width, viewportHeight, headerHeight }, config, ringRatio) {
  const { button, ring } = config, { heightScale } = config.stage;
  const byWidth = ringRatio ?? (width < 1488 ? 1 - 0.25 * clamp((1488 - width) / 742) : 1 + 0.16 * clamp((width - 1488) / 620));
  const byHeight = clamp(1 + (viewportHeight - 850) / 925, 0.8, 1.16);
  const narrow = Math.min(1, width / 746);
  const ringScale = Math.min(byWidth, byHeight) * narrow;
  const cardScale = ringScale + (narrow - ringScale) * 0.28; // 卡片比圆环缩得慢一些
  const radius = 0.5 * ring.diameter * ringScale;
  const gap = ring.gap * (2 * ringScale - cardScale);
  const compact = smooth((746 - width) / 186); // 0 桌面 .. 1 手机

  const arcHeight = 365 * ringScale * (1 - 0.2 * compact);
  const margin = 66 + 57 * cardScale;
  const inner = radius - 52 * cardScale - 18;
  // 手机上标题放进圆弧内侧刚好容得下 348px 宽文字的高度
  const tucked = Math.min(arcHeight, Math.max(0.393 * arcHeight, radius - Math.sqrt(Math.max(0, inner * inner - 30276))));
  const titleDrop = tucked + (arcHeight - tucked) * compact;
  const spacing = 27 - 5 * compact;

  const fullHeight = Math.ceil(margin + Math.max(arcHeight + 18 * ringScale, titleDrop + headerHeight + button.height + spacing + 44));
  const height = Math.round(fullHeight * heightScale);
  const top = margin - (fullHeight - height) * 0.4;
  const baseY = (margin + arcHeight) * heightScale;
  const buttonGap = spacing * heightScale;
  const titleY = Math.min(top + titleDrop, height - headerHeight - button.height - buttonGap - 16);
  const buttonY = Math.round(titleY + headerHeight + buttonGap + button.height / 2); // 按钮中心，也是光源高度

  const fadeEnd = Math.min(height - 40, baseY - (22 + 9 * compact) * cardScale);
  return {
    width, height, radius, gap, baseY, titleY, buttonY,
    scale: cardScale,
    centerY: top + radius,
    arc: createArc(radius, baseY - top),
    buttonMargin: buttonY - button.height / 2 - Math.round(64 * titleY) / 64 - headerHeight,
    fadeStart: fadeEnd - 32 * cardScale,
    fadeEnd,
  };
}

/**
 * 按 stage.fill 等比缩放整个舞台。布局在“虚拟尺寸”（真实尺寸 / zoom）下计算，
 * 再由 CSS 和画布分辨率一起放大，因此卡片、光束、文字的比例关系不变。
 */
export function fitStage(space, config) {
  const { fill } = config.stage;
  if (!(fill > 0)) return { ...computeStage(space, config), zoom: 1 };
  const { width, viewportHeight } = space;
  const phone = width < 746;
  // 窗口较窄时让圆环相对变小，而不是把文字也一起缩小
  const ringRatio = clamp(width / 1230, 0.75, 1);
  const at = (zoom) => ({ ...computeStage({ ...space, width: width / zoom, viewportHeight: 850 }, config, ringRatio), zoom });
  const fits = (stage) => {
    const ringWidth = 2 * stage.radius + 1.3 * config.ring.size.landscape * stage.scale;
    return stage.height * stage.zoom <= fill * viewportHeight && (phone || ringWidth * stage.zoom <= 0.96 * width);
  };
  let low = 0.6, high = phone ? 1 : 4; // 手机上宽度已用满，只允许缩小
  if (fits(at(high))) return at(high);
  for (let i = 0; i < 20; i++) {
    const middle = (low + high) / 2;
    if (fits(at(middle))) low = middle; else high = middle;
  }
  return at(Math.round(low * 1000) / 1000);
}

/** 三种画幅的宽度由 ring.size 给定，其余宽高比在对数尺度上插值；更极端的保持面积不变 */
export function widthForAspect(aspect, { portrait, square, landscape }) {
  const tall = 0.75, wide = 125 / 76;
  if (aspect <= tall) return portrait * Math.sqrt(aspect / tall);
  if (aspect >= wide) return landscape * Math.sqrt(aspect / wide);
  return aspect <= 1
    ? square + (portrait - square) * (Math.log(aspect) / Math.log(tall))
    : square + (landscape - square) * (Math.log(aspect) / Math.log(wide));
}

/** 依次出场的每张照片的卡片尺寸，以及使相邻卡片间隙恒定所需的弧长 */
export function computeCards({ arc, gap, scale }, photos, ring) {
  const sizes = photos.map(({ aspect }) => {
    const w = widthForAspect(aspect, ring.size) * scale;
    return { w, h: w / aspect };
  });
  const { x: tiltX, y: tiltY, z: tiltZ } = ring.tilt;
  const cosX = Math.abs(Math.cos(tiltX * RAD));
  const cosY = Math.abs(Math.cos(tiltY * RAD));
  const shear = Math.abs(Math.sin(tiltX * RAD) * Math.sin(tiltY * RAD));
  // 3D 倾斜后的投影尺寸
  const projected = sizes.map(({ w, h }) => ({ w: Math.max(1, w * cosY + h * shear), h: Math.max(1, h * cosX) }));

  const roll = { cos: Math.cos(tiltZ * RAD), sin: Math.sin(tiltZ * RAD) };
  const boxAt = (s) => {
    const p = arc.at(s);
    return { x: p.x, y: p.y, cos: p.cos * roll.cos - p.sin * roll.sin, sin: p.sin * roll.cos + p.cos * roll.sin };
  };
  const pitches = projected.map((a, i) => { // 二分求弧长
    const b = projected[(i + 1) % projected.length];
    const corner = Math.min(ring.corner * scale, a.w / 2, a.h / 2, b.w / 2, b.h / 2);
    let low = 0, high = (Math.hypot(a.w, a.h) + Math.hypot(b.w, b.h)) * 0.64 + 1.2 * gap;
    for (let step = 0; step < 15; step++) {
      const mid = (low + high) / 2;
      if (roundedRectGap(boxAt(-0.5 * mid), boxAt(-0.5 * mid + mid), a, b, corner) < gap) low = mid;
      else high = mid;
    }
    return high;
  });
  return { sizes, pitches, roll };
}
