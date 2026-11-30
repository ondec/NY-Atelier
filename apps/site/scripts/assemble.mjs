// Copies the built website (website/dist) to dist/ and the built shop (rtw-store/dist, built with base /shop/)
// to dist/shop/, the layout the ny-site Worker serves. Build both apps first (npm run build:sites).
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../../../', import.meta.url);
const out = fileURLToPath(new URL('../dist/', import.meta.url));
const sources = [['website/dist/', ''], ['rtw-store/dist/', 'shop/']];

for (const [source] of sources) {
  const index = fileURLToPath(new URL(`${source}index.html`, root));
  if (!(await stat(index).catch(() => null))?.isFile()) throw new Error(`Build ${source.split('/')[0]} first: ${source}index.html is missing.`);
}
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const [source, target] of sources) await cp(fileURLToPath(new URL(source, root)), `${out}${target}`, { recursive: true });
console.log('Assembled dist/: website at /, shop at /shop/.');
