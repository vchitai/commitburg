/**
 * Build the package that goes to npm into npm-dist/:
 *   cli.mjs        the CLI bundled into one file, no dependencies to install
 *   site/          the prebuilt viewer with its models
 *   package.json   name, version and the command it installs
 *
 * So that `npx <name>` in any repository shows it as a city, with only Node and git on the machine.
 *
 *   bun run release:npm          then:  cd npm-dist && npm publish
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'npm-dist');
const meta = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

rmSync(dist, { recursive: true, force: true });
execFileSync('bun', ['run', '--filter', '@commitburg/viewer', 'build'], { cwd: root, stdio: 'inherit' });

await build({
  entryPoints: [join(root, 'packages/generator/src/cli.ts')],
  outfile: join(dist, 'cli.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'info',
});
// the source starts with a line that asks for bun; what npm installs must ask for node
const cli = readFileSync(join(dist, 'cli.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(dist, 'cli.mjs'), `#!/usr/bin/env node\n${cli}`);
chmodSync(join(dist, 'cli.mjs'), 0o755);

cpSync(join(root, 'packages/viewer/dist'), join(dist, 'site'), { recursive: true });
cpSync(join(root, 'LICENSE'), join(dist, 'LICENSE'));
cpSync(join(root, 'README.md'), join(dist, 'README.md'));
writeFileSync(join(dist, 'package.json'), `${JSON.stringify({
  name: meta.name,
  version: meta.version ?? '0.1.0',
  description: "See what you've built, as a 3D city: a Git history replayed, every file a building, every floor in the colour of its author.",
  license: meta.license,
  author: 'Vong Chi Tai',
  repository: { type: 'git', url: 'git+https://github.com/vchitai/' + meta.name + '.git' },
  homepage: 'https://github.com/vchitai/' + meta.name + '#readme',
  bugs: { url: 'https://github.com/vchitai/' + meta.name + '/issues' },
  type: 'module',
  bin: { [meta.name]: 'cli.mjs' },
  files: ['cli.mjs', 'site', 'LICENSE', 'README.md'],
  engines: { node: '>=20' },
  keywords: ['git', 'visualization', 'code-city', 'threejs', 'history', 'tests'],
}, null, 2)}\n`);
console.log(`npm package written to ${dist}`);
