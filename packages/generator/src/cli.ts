#!/usr/bin/env bun
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { generate } from './generate.ts';
import { buildSite, serveSite } from './site.ts';

const USAGE = `commitburg [folder]            show the repository in that folder (default: this one) as a city
commitburg <command> [options]

Commands:
  generate   read git history and write city.json
  build      write a complete static site: viewer, models, city.json, badge.svg
  serve      build into a temporary folder and open it on localhost

Options:
  --repo <dir>          repository to read (default: current directory)
  --out <path>          output file for generate (default: city.json), folder for build (default: site)
  --branch <name>       branch to follow (default: the checked-out branch)
  --since <date>        only history after this date, for very large repos
  --max-changes <n>     above this many changes, merge commits per author per day (default: 50000)
  --url <address>       public address of the site, so link previews can find their image (build)
  --viewer <dir>        prebuilt viewer to use instead of the bundled one (build, serve)
  --port <n>            port for serve (default: 4173)
  --no-open             do not open the browser (serve)
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string', default: '.' },
      out: { type: 'string' },
      branch: { type: 'string' },
      since: { type: 'string' },
      'max-changes': { type: 'string', default: '50000' },
      url: { type: 'string' },
      viewer: { type: 'string' },
      port: { type: 'string', default: '4173' },
      'no-open': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  // With no command, or a folder where the command would be, show that repository: `npx commitburg`, `npx commitburg ../api`.
  let command = positionals[0] ?? 'serve';
  if (!['generate', 'build', 'serve'].includes(command) && existsSync(command) && statSync(command).isDirectory()) {
    values.repo = command;
    command = 'serve';
  }

  // empty strings arrive from the GitHub Action when an input is left unset
  const base = {
    repo: values.repo || '.',
    branch: values.branch || undefined,
    since: values.since || undefined,
    maxChanges: Number(values['max-changes'] || 50000),
  };

  if (command === 'generate') {
    const out = values.out || 'city.json';
    const city = generate(base);
    writeFileSync(out, JSON.stringify(city));
    const changes = city.commits.reduce((n, c) => n + c[3].length, 0);
    process.stdout.write(
      `${city.repo.name}: ${city.commits.length} commits, ${city.paths.length} paths, ` +
      `${changes} changes, ${city.authors.length} authors, ${city.tags.length} tags -> ${out}\n`,
    );
    return;
  }

  if (command === 'build' || command === 'serve') {
    const out = command === 'build' ? values.out || 'site' : mkdtempSync(join(tmpdir(), 'commitburg-'));
    const site = buildSite({ ...base, out, viewer: values.viewer || undefined, url: values.url || undefined });
    process.stdout.write(`${site.city.repo.name}: ${site.city.commits.length} commits, ${site.buildings} buildings standing -> ${site.out}\n`);
    if (command === 'serve') {
      const port = Number(values.port);
      await serveSite(site.out, port);
      const address = `http://localhost:${port}/`;
      process.stdout.write(`Open ${address}  (Ctrl+C to stop)\n`);
      if (!values['no-open'] && process.stdout.isTTY) openInBrowser(address);
    }
    return;
  }

  throw new Error(`Unknown command "${command}". Run with --help to see the commands.`);
}

/** Best effort: a machine with no browser to open just keeps the address printed above. */
function openInBrowser(address: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [address]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', address]]
    : ['xdg-open', [address]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch { /* nothing to open it with */ }
}

main().catch((err: Error) => {
  process.stderr.write(`commitburg: ${err.message}\n`);
  process.exitCode = 1;
});
