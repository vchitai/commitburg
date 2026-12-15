import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sim, type CityJson } from '@commitburg/core';
import { generate, type GenerateOptions } from './generate.ts';

export interface BuildOptions extends GenerateOptions {
  out: string;
  /** folder holding the prebuilt viewer; found automatically when omitted */
  viewer?: string;
  /** public address of the site, needed for link previews to find their image */
  url?: string;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The prebuilt viewer ships next to the bundled CLI; in the monorepo it is the viewer's dist folder. */
export function findViewer(explicit?: string): string {
  // A folder named on the command line is used or refused; it never silently falls back to another.
  const candidates = explicit
    ? [explicit]
    : [process.env.COMMITBURG_VIEWER, join(here, 'site'), join(here, '..', '..', 'viewer', 'dist')].filter((c): c is string => Boolean(c));
  const found = candidates.find((c) => existsSync(join(c, 'index.html')));
  if (!found) {
    throw new Error(`Cannot find the prebuilt viewer. Looked in: ${candidates.join(', ')}. In the monorepo, run \`bun run build\` first.`);
  }
  return found;
}

const escapeXml = (s: string): string =>
  s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

/** A README badge in the familiar two-tone shape. Widths are estimated; no font metrics are available here. */
export function badgeSvg(buildings: number): string {
  const label = 'commitburg';
  const value = `${buildings.toLocaleString('en-US')} buildings`;
  const w1 = 12 + label.length * 6.4;
  const w2 = 12 + value.length * 6.2;
  const w = Math.round(w1 + w2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${escapeXml(`${label}: ${value}`)}">
  <title>${escapeXml(`${label}: ${value}`)}</title>
  <clipPath id="r"><rect width="${w}" height="20" rx="3"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${Math.round(w1)}" height="20" fill="#3b4652"/>
    <rect x="${Math.round(w1)}" width="${Math.round(w2)}" height="20" fill="#2f8f5b"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${(w1 / 2).toFixed(1)}" y="14">${escapeXml(label)}</text>
    <text x="${(w1 + w2 / 2).toFixed(1)}" y="14">${escapeXml(value)}</text>
  </g>
</svg>
`;
}

/** Count what is standing at the end of the history. */
export function summarize(city: CityJson): { buildings: number; districts: number } {
  const sim = new Sim(city);
  sim.seek(sim.length);
  return { buildings: sim.buildings.size, districts: sim.districts.filter((d) => d.blocks.length > 0).length };
}

/** Write a complete static site: the viewer, its models, city.json and a badge. Nothing needs building afterwards. */
export function buildSite(opts: BuildOptions): { city: CityJson; buildings: number; out: string } {
  const out = resolve(opts.out);
  const viewer = findViewer(opts.viewer);
  const city = generate(opts);

  mkdirSync(out, { recursive: true });
  cpSync(viewer, out, { recursive: true });
  writeFileSync(join(out, 'city.json'), JSON.stringify(city));

  const { buildings } = summarize(city);
  writeFileSync(join(out, 'badge.svg'), badgeSvg(buildings));

  // A preview image committed to the repository replaces the default one.
  const own = join(resolve(opts.repo), 'city-preview.png');
  if (existsSync(own)) cpSync(own, join(out, 'city-preview.png'));

  // Link previews need absolute addresses, and the page title should name the repository.
  const indexPath = join(out, 'index.html');
  let html = readFileSync(indexPath, 'utf8');
  const title = escapeXml(`${city.repo.name} - Commitburg`);
  html = html.replace('<meta property="og:title" content="Commitburg" />', `<meta property="og:title" content="${title}" />`);
  if (opts.url) {
    const base = opts.url.replace(/\/+$/, '');
    html = html.replace('content="city-preview.png"', `content="${escapeXml(base)}/city-preview.png"`);
  }
  writeFileSync(indexPath, html);
  return { city, buildings, out };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8',
};

/** A small static file server for looking at a built site on this machine. Binds to localhost only. */
export function serveSite(root: string, port: number): Promise<void> {
  const base = resolve(root);
  return new Promise((ok, fail) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
      const file = normalize(join(base, path.endsWith('/') ? `${path}index.html` : path));
      // never serve anything outside the site folder
      if (file !== base && !file.startsWith(base + sep)) {
        res.writeHead(403).end();
        return;
      }
      try {
        const body = readFileSync(file);
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
      } catch {
        res.writeHead(404).end('Not found');
      }
    });
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok());
  });
}
