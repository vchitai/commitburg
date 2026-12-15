import type { Group } from './types.ts';

/**
 * What a file is, beyond its group, when the name gives it away. The viewer uses this to
 * vary public buildings: without it every config file is one more solar panel.
 */
export type Flavor =
  | 'townhall'   // the root README: the town hall on the central square
  | 'licence'    // LICENSE, COPYING: a billboard
  | 'depot'      // dependency manifests: a goods depot
  | 'rules'      // linters, formatters, editor settings: traffic lights and road signs
  | 'ignore'     // .gitignore and friends: a dumpster
  | 'power';     // build and compiler settings: windmills and water towers

const MANIFESTS = new Set([
  'package.json', 'go.mod', 'cargo.toml', 'pyproject.toml', 'requirements.txt', 'gemfile',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'pubspec.yaml', 'mix.exs',
  'setup.py', 'setup.cfg', 'pipfile', 'deno.json', 'pnpm-workspace.yaml', 'go.work',
]);

/** The README in the repository root, in any markup. */
export function isTownHall(path: string): boolean {
  return /^readme(\.[a-z]+)?$/i.test(path);
}

export function flavorOf(path: string, group: Group): Flavor | null {
  if (isTownHall(path)) return 'townhall';
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();

  // by name, whatever the extension made of them: COPYING has none, requirements.txt reads as a doc
  if (/^(licen[cs]e|copying|notice|unlicense)(\.|-|$)/.test(base)) return 'licence';
  if (MANIFESTS.has(base)) return 'depot';
  if (group !== 'config') return null;

  if (/ignore$/.test(base) || base === '.gitattributes' || base === '.gitkeep') return 'ignore';
  if (/lint|prettier|editorconfig|stylelint|rubocop|golangci|clang-format|flake8|pylintrc|commitlint|\.vscode|markdownlint|biome|rustfmt|clippy/.test(path.toLowerCase())) return 'rules';
  if (/^(tsconfig|jsconfig|babel|\.babelrc|vite|webpack|rollup|esbuild|turbo|nx|jest|vitest|playwright|tailwind|postcss|next|nuxt|svelte|astro|\.swcrc|\.nvmrc|\.node-version|\.tool-versions|rust-toolchain|\.goreleaser|lerna|angular)/.test(base)) return 'power';
  return null;
}
