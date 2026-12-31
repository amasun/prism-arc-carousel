import { loadAtlas } from './atlas.js';
import { createCarousel } from './carousel.js';
import { resolveConfig, updateConfig } from './config.js';
import { createAsciiLayer } from './layers/ascii.js';
import { createBeamsLayer } from './layers/beams.js';
import { createCardsLayer } from './layers/cards.js';
import { fitStage } from './layout.js';
import { clamp, px, smooth } from './math.js';

// 各层独立限帧，单位秒。卡片每帧都画。
const ASCII_INTERVAL = 1 / 30 - 0.001;
const BEAMS_INTERVAL = 1 / 48;

const TEMPLATE = `<div class="hero-stage">
  <canvas class="hero-ascii" aria-hidden="true"></canvas>
  <canvas class="hero-beams" aria-hidden="true"></canvas>
  <div class="hero-cards" aria-hidden="true"><canvas></canvas></div>
  <div class="hero-copy">
    <header><h1></h1><p></p></header>
    <button type="button"></button>
  </div></div>`;

/**
 * 挂载 hero。选项的完整说明见 hero.d.ts。
 * 三层画布自下而上：字符画 (WebGL2 或 2D) -> 光束 (WebGL2) -> 卡片与颗粒 (WebGL2)。
 */
export function createHero(mount, {
  photos,
  order,
  title = '',
  description = '',
  action = '',
  theme = 'dark',
  config: overrides,
  viewport = document.documentElement,
  onLeave = () => {},
  onError = (error) => console.error('hero:', error),
} = {}) {
  if (!photos?.length) throw new TypeError('createHero 需要至少一张照片：{ photos: [url, ...] }');
  const config = resolveConfig(overrides);
  const root = Object.assign(document.createElement('section'), { className: 'hero', innerHTML: TEMPLATE });
  const [asciiCanvas, beamsCanvas, cardsCanvas] = root.querySelectorAll('canvas');
  const stageElement = root.firstElementChild;
  const surface = root.querySelector('.hero-cards');
  const copy = root.querySelector('.hero-copy');
  const header = copy.querySelector('header');
  const button = copy.querySelector('button');
  copy.querySelector('h1').textContent = title;
  copy.querySelector('p').textContent = description;
  button.textContent = action;
  button.hidden = !action;
  mount.replaceChildren(root);

  const abort = new AbortController(), { signal } = abort;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const systemLight = matchMedia('(prefers-color-scheme: light)');
  const isLight = () => root.dataset.theme === 'light';
  const carousel = createCarousel(surface, config, { onChange: () => { refresh(); } });

  let layers = null, stage = null, scene = null, measured = '';
  let raf = 0, lastTime = 0, onScreen = true, dirty = true, state = 'loading'; // loading | playing | leaving | done
  let clock = 0, beamTime = 0, asciiWait = 0, beamsWait = 0, buttonHover = 0, buttonActive = false, leaveStart = -1;

  // ---------- 布局 ----------
  function measure() {
    const width = root.clientWidth;
    const key = [width, header.offsetHeight, viewport.clientHeight].join();
    if (!width || key === measured) return false;
    measured = key;
    stage = fitStage({ width, viewportHeight: viewport.clientHeight, headerHeight: header.offsetHeight }, config);
    const { zoom } = stage;
    Object.assign(stageElement.style, {
      width: zoom === 1 ? '' : `${stage.width}px`, height: `${stage.height}px`, transform: zoom === 1 ? '' : `scale(${zoom})`,
    });
    root.style.height = `${stage.height * zoom}px`;
    for (const key of ['width', 'height', 'radius']) stageElement.style.setProperty(`--button-${key}`, `${config.button[key]}px`);
    stageElement.style.setProperty('--title-y', px(stage.titleY));
    stageElement.style.setProperty('--button-gap', `${stage.buttonMargin}px`);
    stageElement.style.setProperty('--fade-start', px(stage.fadeStart));
    stageElement.style.setProperty('--fade-end', px(stage.fadeEnd));
    return true;
  }
  function relayout() {
    if (state === 'leaving' || state === 'done' || !measure() || !layers) return;
    carousel.resize(stage);
    drawCards(0);
    refresh();
  }

  // ---------- 绘制 ----------
  const fadeIn = (rate) => (reducedMotion.matches ? 1 : smooth(clock * rate));

  function drawCards(dt, exit = null) {
    scene = carousel.update(dt, { exit });
    layers.cards.begin(exit === null ? dt : 0, stage, isLight());
    scene.poses.forEach(layers.cards.draw);
  }
  function drawAscii(dt) {
    layers.ascii.draw({ stage, cards: scene.targets, dt, fade: fadeIn(1.1), light: isLight(), still: reducedMotion.matches, copyTop: copy.offsetTop });
  }
  function drawBeams() {
    layers.beams.draw({
      stage, targets: scene.targets, time: beamTime, fade: fadeIn(1.02), light: isLight(), buttonHover, lean: scene.lean,
      copy: { top: copy.offsetTop, height: header.offsetHeight },
    });
  }

  // ---------- 主循环 ----------
  function schedule() {
    if (raf || document.hidden || !layers || state === 'done') return;
    // “减少动态效果”下只在内容变化时画一帧
    if (state === 'playing' && (!onScreen || (reducedMotion.matches && !dirty))) return;
    raf = requestAnimationFrame(tick);
  }
  function refresh() { dirty = true; schedule(); }

  function tick(now) {
    raf = 0;
    if (document.hidden || state === 'done') return;
    if (state === 'leaving') return tickLeaving(now);
    if (!onScreen) return;
    const dt = lastTime ? clamp((now - lastTime) / 1000, 0, 0.05) : 0;
    lastTime = now;
    clock += dt;
    beamTime += dt * config.beam.rate;
    asciiWait += dt;
    beamsWait += dt;
    buttonHover += (Number(buttonActive) - buttonHover) * (1 - Math.exp(-7 * dt));

    drawCards(dt);
    for (const target of scene.targets) {
      target.card.flowOffset += dt * config.beam.rate * (config.hover.beamFlow - 1) * smooth(target.lift);
      target.flowOffset = target.card.flowOffset;
    }
    if (dirty || asciiWait >= ASCII_INTERVAL) { drawAscii(asciiWait); asciiWait = 0; }
    if (dirty || beamsWait >= BEAMS_INTERVAL) { drawBeams(); beamsWait = 0; }
    dirty = false;
    schedule();
  }

  // ---------- 散场 ----------
  function leave() {
    if (state !== 'playing') return;
    state = 'leaving';
    button.disabled = true;
    root.dataset.leaving = '';
    if (!reducedMotion.matches) {
      fadeOut(copy, 0.42, 1);
      fadeOut(layers.ascii.canvas, 0.02, 0.75);
      fadeOut(beamsCanvas, 0.02, 0.75);
    }
    schedule();
  }
  function fadeOut(element, hold, duration) { // hold、duration 为散场总时长的比例
    const { opacity } = getComputedStyle(element);
    element.animate(
      [{ opacity, offset: 0 }, { opacity, offset: hold / duration, easing: 'cubic-bezier(.38,0,.48,1)' }, { opacity: 0, offset: 1 }],
      { duration: config.exit.duration * duration, fill: 'forwards' });
  }
  function tickLeaving(now) {
    if (leaveStart < 0) leaveStart = now;
    const t = reducedMotion.matches ? 1 : clamp((now - leaveStart) / config.exit.duration);
    if (!reducedMotion.matches) drawCards(0, t * (0.74 + t * (1.04 - 0.78 * t)));
    if (t < 1) return schedule();
    state = 'done';
    onLeave();
  }

  // ---------- 运行中修改 ----------
  function setTheme(next) {
    theme = next;
    root.dataset.theme = theme === 'auto' ? (systemLight.matches ? 'light' : 'dark') : theme;
    refresh();
  }
  function setConfig(next) {
    updateConfig(config, next);
    measured = ''; // 参数可能影响布局，强制重算
    relayout();
  }

  // ---------- 事件 ----------
  for (const [type, active] of [['focus', true], ['pointerenter', true], ['blur', false], ['pointerleave', false]]) {
    button.addEventListener(type, () => { buttonActive = active; }, { signal });
  }
  button.addEventListener('click', leave, { signal });
  button.addEventListener('keydown', (e) => {
    if (state !== 'playing' || e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    carousel.step(e.key === 'ArrowLeft' ? -1 : 1);
    refresh();
  }, { signal });
  document.addEventListener('visibilitychange', () => { lastTime = 0; schedule(); }, { signal });
  cardsCanvas.addEventListener('webglcontextlost', () => { destroyLayers(); onError(new Error('WebGL context lost')); }, { signal });
  carousel.setStill(reducedMotion.matches);
  reducedMotion.addEventListener('change', () => { carousel.setStill(reducedMotion.matches); refresh(); }, { signal });

  const visibility = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; lastTime = 0; schedule(); });
  visibility.observe(root);
  const resizes = new ResizeObserver(relayout);
  for (const element of [root, header, viewport]) resizes.observe(element);
  systemLight.addEventListener('change', () => setTheme(theme), { signal });

  addEventListener('resize', relayout, { signal }); // 视口高度变化不会触发 ResizeObserver

  // ---------- 启动 ----------
  function destroyLayers() {
    layers?.cards.destroy();
    layers?.beams.destroy();
    layers?.ascii.destroy();
    layers = null;
  }
  function destroy() {
    state = 'done';
    abort.abort();
    cancelAnimationFrame(raf);
    for (const observer of [visibility, resizes]) observer.disconnect();
    carousel.destroy();
    destroyLayers();
    root.remove();
  }

  setTheme(theme);
  measure();
  loadAtlas(photos, order).then((atlas) => {
    if (state !== 'loading') return;
    layers = {
      ascii: createAsciiLayer(asciiCanvas, atlas, config, refresh),
      beams: createBeamsLayer(beamsCanvas, atlas, config),
      cards: createCardsLayer(cardsCanvas, atlas, config),
    };
    state = 'playing';
    measure();
    carousel.resize(stage, atlas.sequence);
    drawCards(0);
    refresh();
  }).catch(onError);

  return { root, config, leave, setTheme, setConfig, destroy };
}
