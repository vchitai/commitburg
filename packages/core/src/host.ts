/**
 * Which source file a test or a doc is about, judged by names alone.
 *
 * Tests and docs often live in trees of their own (`tests/`, `docs/`), far from the code
 * they cover. Drawn as districts of their own they say nothing about coverage. Paired with
 * a source file they become a shed or a garden on that file's lot, and a street of houses
 * shows at a glance which of them are tested and which are written about.
 *
 * Only names are compared. A pairing needs two shared words, or the whole name to be the
 * same single word: `docs/specs/2026-11-27-coin-flags-review.md` goes with
 * `internal/usecases/coin_flags.go`, `docs/ledger.md` with `ledger.go`, and
 * `docs/architecture.md` with nothing.
 *
 * One shared word is too little to say a file is covered, but enough to say which street the
 * text belongs to: `docs/fee-tier-formula.md` is not about `fee_rules.go` in particular, yet
 * it belongs with the fee files more than in a docs district on the far side of town.
 */

/** words that say what kind of file it is, not what it is about */
const NOISE = new Set([
  'test', 'tests', 'spec', 'specs', 'it', 'e2e', 'integration', 'unit', 'bench', 'benchmark',
  'mock', 'mocks', 'fake', 'stub', 'fixture', 'fixtures', 'helper', 'helpers', 'util', 'utils',
  'common', 'shared', 'base', 'main', 'index', 'mod', 'lib', 'src', 'pkg', 'internal', 'cmd', 'app', 'core',
  'doc', 'docs', 'readme', 'guide', 'notes', 'note', 'overview', 'draft', 'design', 'proposal', 'review',
  'plan', 'contract', 'adr', 'rfc', 'api', 'impl', 'type', 'types', 'model', 'models', 'diagram', 'diagrams',
  'the', 'and', 'for', 'with', 'from', 'into', 'of', 'to', 'in', 'on', 'by', 'an', 'is', 'vs', 'new', 'old',
]);

function words(name: string): string[] {
  const out: string[] = [];
  for (const raw of name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || /^\d+$/.test(raw) || /^v\d+$/.test(raw) || NOISE.has(raw)) continue;
    // crude singular, enough to pair `fees.go` with `fee-rules.md`
    const word = raw.length > 3 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw;
    if (!NOISE.has(word) && !out.includes(word)) out.push(word);
  }
  return out;
}

/** The words of a file's own name, extension dropped. */
export function nameWords(path: string): string[] {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.indexOf('.', 1);
  return words(dot < 0 ? base : base.slice(0, dot));
}

/** The words of the directory a file sits in: a per-topic folder names its topic there. */
export function folderWords(path: string): string[] {
  const segs = path.split('/');
  return segs.length < 2 ? [] : words(segs[segs.length - 2]);
}

/** Finds source files by the words in their names. Built once; the list of paths never changes. */
export class NameIndex {
  private readonly byWord = new Map<string, number[]>();
  private readonly wordsOf = new Map<number, string[]>();

  constructor(paths: readonly string[], isSource: (path: number) => boolean) {
    paths.forEach((p, i) => {
      if (!isSource(i)) return;
      const w = nameWords(p);
      if (w.length === 0) return;
      this.wordsOf.set(i, w);
      for (const word of w) {
        let list = this.byWord.get(word);
        if (!list) this.byWord.set(word, (list = []));
        list.push(i);
      }
    });
  }

  /**
   * Source files a name with these words is about, best first: most shared words, then the
   * file with the fewest words of its own left over, then the earlier path.
   */
  match(query: readonly string[]): number[] {
    if (query.length === 0) return [];
    const shared = new Map<number, number>();
    for (const word of query) {
      for (const i of this.byWord.get(word) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    }
    const hits: [path: number, shared: number, extra: number][] = [];
    for (const [i, n] of shared) {
      const own = this.wordsOf.get(i)!.length;
      if (n >= 2 || (own === 1 && query.length === 1)) hits.push([i, n, own - n]);
    }
    return hits.sort((a, b) => b[1] - a[1] || a[2] - b[2] || a[0] - b[0]).map((h) => h[0]);
  }

  /**
   * Source files sharing at least one word, nearest first. A rare word counts for more than
   * a common one: in a payments codebase "merchant" says little and "blacklist" a lot.
   */
  near(query: readonly string[], limit = 24): number[] {
    const score = new Map<number, number>();
    for (const word of query) {
      const list = this.byWord.get(word);
      if (!list) continue;
      for (const i of list) score.set(i, (score.get(i) ?? 0) + 1 / list.length);
    }
    return [...score.entries()]
      .sort((a, b) => b[1] - a[1] || this.wordsOf.get(a[0])!.length - this.wordsOf.get(b[0])!.length || a[0] - b[0])
      .slice(0, limit)
      .map((e) => e[0]);
  }
}
