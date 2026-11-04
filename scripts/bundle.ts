/** Folds the Vite build into one HTML file that runs anywhere, with nothing else to host. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIST = 'dist';
const assets = join(DIST, 'assets');
const files = readdirSync(assets);
const js = files.filter((f) => f.endsWith('.js'));
const css = files.filter((f) => f.endsWith('.css'));
if (js.length !== 1 || css.length !== 1) {
  throw new Error(`Expected one script and one stylesheet, found: ${files.join(', ')}`);
}

// `</script` inside the code would end the inline tag early.
const script = readFileSync(join(assets, js[0]), 'utf8').replace(/<\/script/gi, '<\\/script');
const style = readFileSync(join(assets, css[0]), 'utf8');

let html = readFileSync(join(DIST, 'index.html'), 'utf8');
html = html.replace(/\s*<script[^>]*src="[^"]*"[^>]*><\/script>/g, '');
html = html.replace(/\s*<link[^>]*rel="stylesheet"[^>]*>/g, '');
html = html.replace(/\s*<link[^>]*rel="modulepreload"[^>]*>/g, '');
// Function replacers, because the code is full of `$` patterns that a string would interpret.
html = html.replace('</head>', () => `<style>${style}</style>\n</head>`);
html = html.replace('</body>', () => `<script type="module">${script}</script>\n</body>`);

const out = join(DIST, 'golden-finger.html');
writeFileSync(out, html);
console.log(`${out}: ${(html.length / 1024).toFixed(0)} KB`);
