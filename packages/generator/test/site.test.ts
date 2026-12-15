import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { badgeSvg, buildSite, findViewer, serveSite } from '../src/site.ts';

let work: string;
let repo: string;
let viewer: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'commitburg-site-'));
  repo = join(work, 'repo');
  viewer = join(work, 'viewer');
  mkdirSync(repo);
  mkdirSync(join(viewer, 'models'), { recursive: true });
  // a stand-in for the prebuilt viewer: only the parts buildSite touches
  writeFileSync(join(viewer, 'index.html'),
    '<meta property="og:title" content="Commitburg" />\n<meta property="og:image" content="city-preview.png" />');
  writeFileSync(join(viewer, 'models', 'a.glb'), 'glb');
  writeFileSync(join(viewer, 'city-preview.png'), 'default');

  const git = (...args: string[]): void => {
    execFileSync('git', ['-C', repo, '-c', 'user.name=Ann <A>', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
  };
  git('init', '-q', '-b', 'main', '.');
  writeFileSync(join(repo, 'README.md'), 'hello\n');
  writeFileSync(join(repo, 'main.go'), 'package main\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
});

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('buildSite', () => {
  it('writes a complete site: viewer, data and badge', () => {
    const out = join(work, 'site');
    const site = buildSite({ repo, out, viewer, url: 'https://ann.example/city/' });
    expect(site.buildings).toBe(2);
    expect(existsSync(join(out, 'models', 'a.glb'))).toBe(true);
    expect(JSON.parse(readFileSync(join(out, 'city.json'), 'utf8')).paths.sort()).toEqual(['README.md', 'main.go']);
    expect(readFileSync(join(out, 'badge.svg'), 'utf8')).toContain('2 buildings');

    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(html).toContain('content="https://ann.example/city/city-preview.png"'); // absolute, no doubled slash
    expect(html).toContain('repo - Commitburg');
  });

  it('prefers a preview image committed to the repository', () => {
    writeFileSync(join(repo, 'city-preview.png'), 'mine');
    const out = join(work, 'site2');
    buildSite({ repo, out, viewer });
    expect(readFileSync(join(out, 'city-preview.png'), 'utf8')).toBe('mine');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('content="city-preview.png"');
  });

  it('says where it looked when the viewer is missing', () => {
    expect(() => findViewer(join(work, 'nowhere'))).toThrow(/Cannot find the prebuilt viewer/);
  });
});

describe('badgeSvg', () => {
  it('is well-formed and groups thousands', () => {
    const svg = badgeSvg(12345);
    expect(svg).toContain('12,345 buildings');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });
});

describe('serveSite', () => {
  it('serves files from the site and nothing outside it', async () => {
    const out = join(work, 'site');
    const port = 41000 + Math.floor(Math.random() * 2000);
    await serveSite(out, port);
    const ok = await fetch(`http://127.0.0.1:${port}/`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('text/html');
    expect((await fetch(`http://127.0.0.1:${port}/city.json`)).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${port}/missing.txt`)).status).toBe(404);
    // an encoded climb out of the folder must not reach the repository next door
    const escape = await fetch(`http://127.0.0.1:${port}/..%2Frepo%2Fmain.go`);
    expect([403, 404]).toContain(escape.status);
    expect(await escape.text()).not.toContain('package main');
  });
});
