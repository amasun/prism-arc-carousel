import { createHero } from '../hero.js';
import { base, content, fit } from './content.js';
import { createPanel } from './panel.js';

const query = new URLSearchParams(location.search);
const mount = document.getElementById('mount');
document.body.toggleAttribute('data-fit', fit);
if (query.get('ascii') === '2d') base.ascii = { ...base.ascii, renderer: '2d' };
const state = { theme: query.get('theme') === 'light' ? 'light' : 'dark', config: base, content };
let hero, replayTimer;

function start() {
  clearTimeout(replayTimer);
  hero?.destroy();
  document.body.dataset.theme = state.theme;
  hero = createHero(mount, {
    ...state.content,
    theme: state.theme,
    config: state.config,
    viewport: document.querySelector('[data-hero-viewport]'),
    // 散场后重新入场
    onLeave: () => { replayTimer = setTimeout(start, 600); },
    onError: (error) => { console.error(error); mount.append(`Render failed: ${error.message}`); },
  });
}
start();

if (query.get('panel') !== '0') createPanel({
  onConfig(config) { state.config = config; hero.setConfig(config); },
  onTheme(theme) { state.theme = theme; document.body.dataset.theme = theme; hero.setTheme(theme); },
  onPhotos(photos) { state.content = photos ? { ...content, photos, order: undefined } : content; start(); },
  onReplay: start,
  theme: state.theme,
  base,
});
