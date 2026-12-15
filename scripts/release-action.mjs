/**
 * Build everything the GitHub Action needs into action/dist:
 *   commitburg.mjs   the CLI bundled into one file, no node_modules required
 *   site/            the prebuilt viewer with its models
 *
 * GitHub runs an action straight from the repository, so action/dist must be committed.
 *
 *   bun run release:action
 */
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'action', 'dist');

rmSync(dist, { recursive: true, force: true });
execFileSync('bun', ['run', '--filter', '@commitburg/viewer', 'build'], { cwd: root, stdio: 'inherit' });

await build({
  entryPoints: [join(root, 'packages/generator/src/cli.ts')],
  outfile: join(dist, 'commitburg.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'info',
});

cpSync(join(root, 'packages/viewer/dist'), join(dist, 'site'), { recursive: true });
console.log(`action bundle written to ${dist}`);
