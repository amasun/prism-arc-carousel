// Bundles the demo into one offline HTML file: dist/prism-arc-carousel.html
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const dir = '.';
const out = 'dist/prism-arc-carousel.html';

/** new URL('x.webp|jpg', import.meta.url).href -> data URI */
const inlineImages = {
  name: 'inline-images',
  setup({ onLoad }) {
    onLoad({ filter: /\/presets\/.*\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, 'utf8');
      for (const [code, file, type] of contents.matchAll(/new URL\('([^']+\.(webp|jpg))', import\.meta\.url\)\.href/g)) {
        const data = (await readFile(resolve(dirname(path), file))).toString('base64');
        contents = contents.replace(code, () => `'data:image/${type === 'jpg' ? 'jpeg' : type};base64,${data}'`);
      }
      return { contents };
    });
  },
};
const bundle = async (entry, options) => (await build({
  entryPoints: [`${dir}/src/demo/${entry}`], bundle: true, write: false, charset: 'utf8', ...options,
})).outputFiles[0].text;

const js = await bundle('main.js', { format: 'iife', plugins: [inlineImages] });
const css = await bundle('demo.css');
const html = (await readFile(`${dir}/index.html`, 'utf8'))
  .replace('<link rel="stylesheet" href="src/demo/demo.css">', () => `<style>\n${css}</style>`)
  .replace('<script type="module" src="src/demo/main.js"></script>', () => `<script>\n${js.replaceAll('</script', '<\\/script')}</script>`);
if (html.includes('src="src/') || html.includes('href="src/') || js.includes('import.meta')) throw new Error('inline failed');
await mkdir('dist', { recursive: true });
await writeFile(out, html);
console.log(`${out} ${(html.length / 1024).toFixed(0)} KB`);
