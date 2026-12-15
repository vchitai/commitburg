import type { Group } from './types.ts';
import type { Override } from './rules.default.ts';

const IGNORED_DIRS = new Set(['vendor', 'node_modules', 'dist', 'build', '.git']);
const LOCKFILES = new Set([
  'go.sum', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'cargo.lock',
  'composer.lock', 'gemfile.lock', 'poetry.lock', 'bun.lockb',
]);
const TEST_DIRS = new Set(['test', 'tests', '__tests__']);
const INFRA_DIRS = new Set(['k8s', 'helm', 'deploy']);
const DOC_EXT = new Set(['md', 'mdx', 'rst', 'txt']);
const CONFIG_EXT = new Set(['yaml', 'yml', 'json', 'toml', 'ini']);

const GENERATED_DIRS = new Set(['generated', '__generated__', '__snapshots__']);
/** file names that code generators leave behind, across ecosystems. Matched against the lower-cased base name. */
const GENERATED: RegExp[] = [
  /\.pb(\.gw)?\.(go|cc|h|ts|js)$/, /_pb2(_grpc)?\.pyi?$/, /_grpc\.pb\.go$/,
  /_gen\.go$/, /\.gen\.(go|ts|tsx|js)$/, /_generated\.(go|ts|js)$/, /^zz_generated/, /^wire_gen\.go$/,
  /\.generated\.[^.]+$/, /\.g\.(dart|cs)$/, /\.freezed\.dart$/, /\.designer\.cs$/,
  /^mock_.*\.go$/, /_mock\.go$/, /\.sql\.go$/, /\.snap$/,
];

/** extension -> language name, used for roof colour */
export const LANGUAGES: Record<string, string> = {
  go: 'Go', ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript',
  mjs: 'JavaScript', cjs: 'JavaScript', py: 'Python', rs: 'Rust', java: 'Java', kt: 'Kotlin',
  rb: 'Ruby', php: 'PHP', c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#',
  swift: 'Swift', scala: 'Scala', dart: 'Dart', lua: 'Lua', sh: 'Shell', vue: 'Vue',
  svelte: 'Svelte', ex: 'Elixir', exs: 'Elixir', html: 'HTML', css: 'CSS', scss: 'CSS',
};

function ext(base: string): string {
  const i = base.lastIndexOf('.');
  return i <= 0 ? '' : base.slice(i + 1).toLowerCase();
}

export function languageOf(path: string): string | null {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return LANGUAGES[ext(base)] ?? null;
}

const globCache = new Map<string, RegExp>();
function globToRegExp(glob: string): RegExp {
  let re = globCache.get(glob);
  if (!re) {
    const src = glob
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/?/g, '\u0000')
      .replace(/\*/g, '[^/]*')
      .replace(/\u0000/g, '.*');
    re = new RegExp(`^${src}$`);
    globCache.set(glob, re);
  }
  return re;
}

/**
 * First matching rule wins. The order matters: `main_test.go` must become a test
 * annex before it can be taken for main code.
 */
export function classify(path: string, overrides: Override[] = []): Group | 'ignore' {
  for (const o of overrides) if (globToRegExp(o.pattern).test(path)) return o.group;

  const segs = path.split('/');
  const base = segs[segs.length - 1];
  const lower = base.toLowerCase();
  const dirs = segs.slice(0, -1).map((s) => s.toLowerCase());
  const e = ext(base);

  // 0. ignore
  if (dirs.some((d) => IGNORED_DIRS.has(d))) return 'ignore';
  if (LOCKFILES.has(lower)) return 'ignore';
  if (/\.min\.(js|css)$/.test(lower)) return 'ignore';

  // 0b. machine-written code: drawn, but as prefab sheds, so it cannot pass for somebody's tower
  if (GENERATED.some((re) => re.test(lower)) || dirs.some((d) => GENERATED_DIRS.has(d))) return 'generated';

  // 1. test
  if (/_test\.go$/.test(lower) || /\.(test|spec)\.[^.]+$/.test(lower)) return 'test';
  if (/^test_.*\.py$|_test\.py$/.test(lower)) return 'test';
  if (dirs.some((d) => TEST_DIRS.has(d))) return 'test';

  // 2. infra
  if (lower.startsWith('dockerfile') || lower.endsWith('.dockerfile') || lower.startsWith('docker-compose')) return 'infra';
  if (base === 'Makefile' || base === 'Jenkinsfile' || e === 'tf') return 'infra';
  if (path.startsWith('.github/workflows/')) return 'infra';
  if (dirs.some((d) => INFRA_DIRS.has(d))) return 'infra';

  // 3. interface
  if (e === 'proto' || e === 'graphql' || e === 'gql') return 'interface';
  if (/^openapi.*\.(ya?ml|json)$/.test(lower)) return 'interface';

  // 4. data
  if (e === 'sql' || dirs.includes('migrations')) return 'data';

  // 5. docs
  if (DOC_EXT.has(e) || dirs.includes('docs') || lower.startsWith('license')) return 'docs';

  // 6. config
  if (CONFIG_EXT.has(e) || base.startsWith('.')) return 'config';

  // 7. main code
  if (LANGUAGES[e]) return 'code';

  // 8. everything else
  return 'other';
}

/**
 * Paths a test file may be paired with, in the same directory, most specific first.
 * `foo_test.go` -> `foo.go`; `foo.test.ts` -> `foo.ts`, `foo.tsx`, ...; `test_foo.py` -> `foo.py`.
 * A test named after one case of what it tests falls back word by word:
 * `deposit_poller_integration_test.go` -> `deposit_poller_integration.go`, `deposit_poller.go`, `deposit.go`.
 */
export function testedSourceCandidates(path: string): string[] {
  const slash = path.lastIndexOf('/');
  const dir = path.slice(0, slash + 1);
  const base = path.slice(slash + 1);
  let stem: string;
  let exts: string[];
  let m: RegExpMatchArray | null;
  if ((m = base.match(/^(.*)_test\.(go|py)$/))) [stem, exts] = [m[1], [m[2]]];
  else if ((m = base.match(/^test_(.*)\.py$/))) [stem, exts] = [m[1], ['py']];
  else if ((m = base.match(/^(.*)\.(?:test|spec)\.([^.]+)$/))) [stem, exts] = [m[1], [...new Set([m[2], 'ts', 'tsx', 'js', 'jsx', 'vue', 'svelte'])]];
  else return [];

  const out: string[] = [];
  for (let depth = 0; stem && depth < 5; depth++) {
    for (const x of exts) out.push(`${dir}${stem}.${x}`);
    const cut = Math.max(stem.lastIndexOf('_'), stem.lastIndexOf('-'), stem.lastIndexOf('.'));
    stem = cut > 0 ? stem.slice(0, cut) : '';
  }
  return out;
}
