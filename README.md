# Prism Arc Carousel

[![Prism Arc Carousel preview](docs/preview.gif)](https://github.com/amasun/prism-arc-carousel/releases/latest/download/prism-arc-carousel.mp4)

A WebGL2 photo carousel with no runtime dependencies. Photos drift along an arc, dissolve into dust at both ends, and send prismatic light toward the button. An ASCII rendering of the top photo glows behind them.

**[Live demo](https://amasun.github.io/prism-arc-carousel/)** · **[Watch the video (1080p60)](https://github.com/amasun/prism-arc-carousel/releases/latest/download/prism-arc-carousel.mp4)** · **[Download the offline demo](https://github.com/amasun/prism-arc-carousel/releases/latest/download/prism-arc-carousel.html)**

## Use it

Copy `src/` into your project. You can leave out `src/demo/` and `src/presets/`.

```js
import { createHero } from './hero.js';
import './hero.css'; // or use a <link>

const hero = createHero(document.querySelector('#hero'), {
  photos: ['/a.jpg', '/b.jpg', { src: '/c.jpg', aspect: 0.75 }], // cross-origin images need CORS
  title: 'Title',
  description: 'Description',
  action: 'Start',      // leave out for no button
  theme: 'auto',        // dark | light | auto
  config: { ring: { pace: 60 } },
  onLeave: () => {},    // after the button is clicked and the exit animation ends
});

hero.setConfig({ ring: { diameter: 700 } });
hero.setTheme('light');
hero.destroy();
```

- **Tune it in the demo.** Adjust the sliders, then press **Export** to copy the settings as code for `createHero()`.
- **All options** are typed in [`src/hero.d.ts`](src/hero.d.ts). All parameters and defaults are in [`src/config.js`](src/config.js).
- **The background is transparent.** Set colors and fonts with `--hero-text`, `--hero-muted`, `--hero-font`, `--hero-title-font`, `--hero-button-bg`, `--hero-button-hover` and `--hero-button-text`.
- **Fill the window** with `config.stage.fill`, for example `0.94`. The default `0` keeps the base size.

## How it works

| Layer, bottom to top | Technique | Files |
|---|---|---|
| ASCII backdrop | One instanced draw at 30 fps, with a Canvas 2D fallback | `layers/ascii.js`, `layers/sprites.js` |
| Prism beams | Instanced, additive blending, tinted by the photo edges | `layers/beams.js`, `shaders/beam.glsl.js` |
| Cards and dust | Two passes per card that share one dissolve function | `layers/cards.js`, `shaders/dissolve.glsl.js` |

Rendering pauses when the carousel is off screen, and `prefers-reduced-motion` is respected.

## Requirements

- WebGL2. Without it, `onError` is called and the text and button stay visible.
- Each instance uses three WebGL contexts. Browsers usually allow about 16, so call `destroy()` when you are done.
- Tested in Chrome on macOS only.

## Develop

```bash
npm start        # http://localhost:4173
npm install
npm run build    # dist/prism-arc-carousel.html, one offline file
```

Code comments are in Chinese.

## Credits

The visual effect is modelled on the hero of [Jimeng Style Lab](https://jimeng.jianying.com/ai-tool/style-lab), studied from the public page and rewritten as a reusable component. This project is not affiliated with Jimeng and includes none of its images or fonts. The demo pictures were generated with code for this repository.

## License

[MIT](LICENSE)

## 中文说明

零运行时依赖的 WebGL2 照片轮播组件：照片沿圆弧漂移，在两端溶解成颗粒，并向按钮投射棱镜光束，背后是当前照片的字符画。

把 `src/` 复制到项目里，按上面的示例调用 `createHero()` 即可。可以先在[在线演示](https://amasun.github.io/prism-arc-carousel/)里调参数，再点 **Export** 复制成代码。效果参考即梦 Style Lab 首屏，与即梦官方无关，不含其图片和字体。
