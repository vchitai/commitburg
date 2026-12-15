import { describe, expect, it } from 'vitest';
import { NO_HISTORY, Sim, cityFromTree, linesFromBytes, type TreeFile } from '../src/index.ts';

const T = 1_800_000_000;
const file = (path: string, size = 3200): TreeFile => ({ path, size });

describe('linesFromBytes', () => {
  it('guesses about a line for every 32 bytes, and at least one for anything not empty', () => {
    expect(linesFromBytes(0)).toBe(0);
    expect(linesFromBytes(5)).toBe(1);
    expect(linesFromBytes(3200)).toBe(100);
    expect(linesFromBytes(-1)).toBe(0);
  });
});

describe('cityFromTree', () => {
  const files = [
    file('README.md'), file('go.mod', 200),
    file('internal/ledger/ledger.go', 9600), file('internal/ledger/ledger_test.go'),
    file('internal/fees/fee_rules.go'), file('cmd/api/main.go'),
    file('docs/ledger.md'), file('docs/architecture.md'),
    file('assets/logo.png', 50_000), file('node_modules/x/index.js'),
  ];
  const city = cityFromTree('acme/pay', 'HEAD', files, T);

  it('says what it is', () => {
    expect(city.preview).toBe(true);
    expect(city.authors).toEqual([NO_HISTORY]);
    expect(city.repo).toEqual({ name: 'acme/pay', head: 'HEAD', generatedAt: T });
    expect(city.commits.every((c) => c[0] === T && c[1] === 0 && c[2] === '')).toBe(true);
  });

  it('leaves out what the generator leaves out', () => {
    expect(city.paths).not.toContain('node_modules/x/index.js');
    expect(city.paths).toContain('internal/ledger/ledger.go');
  });

  it('adds every file once, with lines guessed from its size', () => {
    const added = city.commits.flatMap((c) => c[3]);
    expect(added.map((ch) => ch[0]).sort((a, b) => a - b)).toEqual(city.paths.map((_, i) => i));
    expect(added.every((ch) => ch[1] === 'A' && ch[3] === 0)).toBe(true);
    const ledger = added.find((ch) => city.paths[ch[0]] === 'internal/ledger/ledger.go')!;
    expect(ledger[2]).toBe(300);
  });

  it('puts up source before the tests and docs about it, so they can be paired', () => {
    const order = city.commits.flatMap((c) => c[3]).map((ch) => city.paths[ch[0]]);
    expect(order.indexOf('internal/ledger/ledger.go')).toBeLessThan(order.indexOf('internal/ledger/ledger_test.go'));
    expect(order.indexOf('cmd/api/main.go')).toBeLessThan(order.indexOf('docs/ledger.md'));

    const sim = new Sim(city);
    sim.seek(sim.length);
    const at = (p: string) => sim.buildings.get(city.paths.indexOf(p))!;
    expect(at('internal/ledger/ledger_test.go').annex).toBe(true);
    expect(at('internal/ledger/ledger_test.go').lot).toEqual(at('internal/ledger/ledger.go').lot);
    expect(at('docs/ledger.md').lot).toEqual(at('internal/ledger/ledger.go').lot);
    expect(at('docs/architecture.md').annex).toBe(false);
  });

  it('never mixes two directories in one step, and sends no cars', () => {
    for (const c of city.commits) {
      const tops = new Set(c[3].map((ch) => city.paths[ch[0]].split('/')[0]));
      expect(tops.size).toBe(1);
    }
    const sim = new Sim(city);
    const ops = [];
    for (let i = 0; i < sim.length; i++) ops.push(...sim.step());
    expect(ops.some((o) => o.t === 'vehicle')).toBe(false);
    expect(ops.filter((o) => o.t === 'build')).toHaveLength(city.paths.length);
  });

  it('builds a large repository in steps of forty files at most, and a small one a file at a time', () => {
    const many = cityFromTree('a/b', 'HEAD', Array.from({ length: 5000 }, (_, i) => file(`src/pkg${i % 50}/f${i}.go`)), T);
    expect(Math.max(...many.commits.map((c) => c[3].length))).toBe(40);
    expect(many.commits.length).toBe(125);
    const few = cityFromTree('a/b', 'HEAD', Array.from({ length: 30 }, (_, i) => file(`src/f${i}.go`)), T);
    expect(few.commits.length).toBe(30);
  });

  it('gives the same city for the same files in any order', () => {
    const again = cityFromTree('acme/pay', 'HEAD', [...files].reverse(), T);
    expect(again).toEqual(city);
  });

  it('makes an empty city from no files', () => {
    const none = cityFromTree('a/b', 'HEAD', [], T);
    expect(none.commits).toEqual([]);
    expect(new Sim(none).length).toBe(0);
  });
});
