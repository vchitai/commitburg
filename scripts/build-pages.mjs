/**
 * Put together the project's own site into pages-dist/:
 *   index.html, shots/   the page in pages/
 *   app/                 the prebuilt viewer, the same one the action ships
 *   cities/              the example histories the page links to
 *
 * Only copies files, so the Pages workflow needs nothing installed.
 *
 *   node scripts/build-pages.mjs [out]
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, 'pages-dist'));
const viewer = join(root, 'action', 'dist', 'site');
if (!existsSync(join(viewer, 'index.html'))) throw new Error('No prebuilt viewer in action/dist/site. Run: bun run release:action');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'pages'), out, { recursive: true });
cpSync(viewer, join(out, 'app'), { recursive: true });
mkdirSync(join(out, 'cities'));
for (const file of readdirSync(join(root, 'examples'))) {
  if (file.endsWith('.city.json')) cpSync(join(root, 'examples', file), join(out, 'cities', file));
}
console.log(`site written to ${out}`);
