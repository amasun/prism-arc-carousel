import { DEFAULTS, resolveConfig } from '../config.js';

/**
 * 控制面板只挑效果明显的参数，全部参数见 config.js。
 * [标签, 参数路径, 最小, 最大, 步长]；路径指向一组数值时（卡片大小）按倍率整体缩放。
 */
const GROUPS = {
  Stage: [
    ['Size', 'stage.fill', 0.4, 1, 0.01],
  ],
  Ring: [
    ['Diameter', 'ring.diameter', 600, 1000, 2],
    ['Card size', 'ring.size', 0.6, 1.4, 0.01],
    ['Gap', 'ring.gap', 20, 180, 1],
    ['Corner', 'ring.corner', 0, 30, 1],
    ['Speed', 'ring.pace', 0, 160, 1],
  ],
  Dissolve: [
    ['Band', 'dissolve.bandTime', 0.6, 4, 0.05],
    ['Reach', 'dissolve.reach', 0, 100, 1],
    ['Variation', 'dissolve.grainVariation', 0, 1, 0.01],
    ['Cold glow', 'heat.amount', 0, 1, 0.01],
  ],
  'Prism beams': [
    ['Strength', 'beam.strength', 0, 1, 0.01],
    ['Width', 'beam.width', 1, 4, 0.05],
    ['Bend', 'beam.turn', 0, 1.2, 0.01],
    ['Dispersion', 'beam.split', 0, 0.8, 0.01],
    ['Photo tint', 'beam.tint', 0, 1, 0.01],
    ['Edge detail', 'beam.tintDetail', 0, 1, 0.01],
    ['Flow', 'beam.rate', 0, 3, 0.05],
  ],
  'ASCII backdrop': [
    ['Opacity dark', 'ascii.strength.dark', 0, 1, 0.01],
    ['Opacity light', 'ascii.strength.light', 0, 1.5, 0.01],
    ['Coverage', 'ascii.spread', 0, 1, 0.01],
    ['Glyph size', 'ascii.cell', 3, 12, 0.5],
    ['Halo', 'ascii.halo', 0, 100, 1],
  ],
};

const read = (object, path) => path.split('.').reduce((value, key) => value[key], object);
const element = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** 逆时针返回箭头 */
const RESET_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5v3.8h3.8M2.9 6.3a5.5 5.5 0 1 1-.3 3.2"/></svg>`;

/** 托盘向上箭头 */
const EXPORT_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10V2M4.8 5.2 8 2l3.2 3.2M2.5 9.5v4h11v-4"/></svg>`;

/** 与组件默认值不同的参数；组件默认值不必写进项目 */
function difference(config, defaults) {
  const result = {};
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === 'object') {
      const inner = difference(value, defaults[key]);
      if (Object.keys(inner).length) result[key] = inner;
    } else if (value !== defaults[key]) result[key] = value;
  }
  return result;
}
const toSource = (config) => JSON.stringify(config, null, 2).replace(/"(\w+)":/g, '$1:').replaceAll('"', "'");

/** 路径与数值 -> 可传给 setConfig 的嵌套对象，写入 target */
function write(target, defaults, path, value) {
  const keys = path.split('.'), last = keys.pop();
  const group = keys.reduce((node, key) => (node[key] ??= {}), target);
  const base = read(defaults, path);
  group[last] = typeof base === 'number' ? value
    : Object.fromEntries(Object.entries(base).map(([key, size]) => [key, +(size * value).toFixed(2)]));
}

export function createPanel({ onConfig, onTheme, onPhotos, onReplay, theme, base = {} }) {
  const defaults = resolveConfig(base);
  const sliders = [];

  function slider([label, path, min, max, step]) {
    const value = read(defaults, path), initial = typeof value === 'number' ? value : 1;
    const input = element('input', { type: 'range', min, max, step, value: initial, ariaLabel: label });
    const output = element('output');
    // 数字本身就是复原按钮：悬停或键盘聚焦时换成图标
    const reset = element('button', { type: 'button', className: 'panel-reset', title: 'Reset', ariaLabel: `Reset ${label}` });
    reset.innerHTML = RESET_ICON;
    reset.prepend(output);
    const show = () => {
      output.textContent = +Number(input.value).toFixed(2);
      input.style.setProperty('--filled', `${(100 * (input.value - min)) / (max - min)}%`);
    };
    // 滑块会把默认值吸附到步长上，因此用 touched 区分“没动过”，保证默认画面精确
    const item = {
      path, touched: false,
      get value() { return Number(input.value); },
      reset() { item.touched = false; input.value = initial; show(); },
    };
    input.addEventListener('input', () => { item.touched = true; show(); apply(); });
    reset.addEventListener('click', () => { item.reset(); apply(); });
    show();
    sliders.push(item);
    return element('label', { className: 'panel-row' }, element('span', { textContent: label }), input, reset);
  }

  /** 改动过的取新值，其余为演示页默认值 */
  function current() {
    const config = structuredClone(defaults);
    for (const item of sliders) if (item.touched) write(config, defaults, item.path, item.value);
    return config;
  }
  const apply = () => onConfig(current());

  const button = (textContent, onclick) => element('button', { type: 'button', textContent, onclick });
  const themeButton = button('', () => { theme = theme === 'dark' ? 'light' : 'dark'; showTheme(); onTheme(theme); });
  const showTheme = () => { themeButton.textContent = theme === 'dark' ? 'Light theme' : 'Dark theme'; };
  showTheme();

  const picker = element('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  let urls = [];
  const usePhotos = (files) => {
    const old = urls;
    urls = files.map((file) => URL.createObjectURL(file));
    onPhotos(urls.length ? urls : null);
    old.forEach((url) => URL.revokeObjectURL(url));
  };
  picker.addEventListener('change', () => { if (picker.files.length) usePhotos([...picker.files]); picker.value = ''; });

  // 导出的代码可直接粘贴到项目的 createHero 选项里
  const exportButton = button('', async () => {
    const text = `theme: '${theme}',\nconfig: ${toSource(difference(current(), DEFAULTS))},`;
    const done = await navigator.clipboard.writeText(text).then(() => true, () => false);
    if (!done) prompt('Copy this code into createHero options', text);
    exportLabel.textContent = done ? 'Copied' : 'Export';
    setTimeout(() => { exportLabel.textContent = 'Export'; }, 1200);
  });
  const exportLabel = element('span', { textContent: 'Export' });
  exportButton.title = 'Copy settings as code for createHero()';
  exportButton.innerHTML = EXPORT_ICON;
  exportButton.append(exportLabel);

  const groups = Object.entries(GROUPS).map(([title, rows]) => element('section', { className: 'panel-group' },
    element('h2', { textContent: title }), ...rows.map(slider)));

  groups[0].append(element('div', { className: 'panel-actions' },
    button('Replay intro', onReplay), themeButton,
    button('Use my photos', () => picker.click()), button('Default photos', () => usePhotos([])),
    exportButton, button('Reset', () => { sliders.forEach((item) => item.reset()); apply(); }),
    picker));

  const panel = element('details', { className: 'panel', open: innerWidth >= 746 },
    element('summary', { textContent: 'Controls' }),
    element('div', { className: 'panel-body' }, ...groups));
  document.body.append(panel);
  return panel;
}
