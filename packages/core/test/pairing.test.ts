import { describe, expect, it } from 'vitest';
import { Sim, type CityJson } from '../src/index.ts';

const T0 = 1_700_000_000;

function city(paths: string[], order: number[][] = [paths.map((_, i) => i)]): CityJson {
  return {
    version: 1, repo: { name: 'test/pairing', head: 'abc1234', generatedAt: 0 }, authors: ['Ann'], tags: [], paths,
    commits: order.map((files, c) => [T0 + c * 86_400, 0, `c${c}`, files.map((i) => [i, 'A', 40, 0] as [number, 'A', number, number])]),
  };
}
const run = (c: CityJson, rules = {}): Sim => {
  const sim = new Sim(c, rules);
  sim.seek(sim.length);
  return sim;
};

describe('pairing tests and docs with the file they are about', () => {
  it('puts a test from a tree of its own on the lot of the source it names', () => {
    const sim = run(city(['internal/usecases/merchant_profile.go', 'tests/integration/merchant_profile_test.go']));
    const [src, test] = [0, 1].map((i) => sim.buildings.get(i)!);
    expect(test.annex).toBe(true);
    expect(test.lot).toEqual(src.lot);
    expect(test.slot).toBe(1);
    expect(sim.districts.map((d) => d.name)).not.toContain('tests'); // no district was claimed for it
  });

  it('puts a doc on the lot of the source it names, as a garden', () => {
    const sim = run(city(['internal/usecases/coin_flags.go', 'docs/specs/2026-11-27-coin-flags-review.md', 'docs/architecture.md']));
    const [src, doc, loose] = [0, 1, 2].map((i) => sim.buildings.get(i)!);
    expect(doc.annex).toBe(true);
    expect(doc.lot).toEqual(src.lot);
    expect(doc.slot).toBe(4);
    expect(loose.annex).toBe(false); // about nothing in particular: a park in the docs district
    expect(sim.districts[loose.lot.district].name).toBe('docs');
  });

  it('pairs a test named after one case with the source it is a case of', () => {
    const sim = run(city(['pkg/deposit.go', 'pkg/deposit_poller_integration_test.go']));
    expect(sim.buildings.get(1)!.annex).toBe(true);
    expect(sim.buildings.get(1)!.lot).toEqual(sim.buildings.get(0)!.lot);
  });

  it('gives a lot three sheds and two gardens, then sends the rest elsewhere', () => {
    const paths = [
      'pkg/order.go',
      'pkg/order_test.go', 'pkg/order_a_test.go', 'pkg/order_b_test.go', 'pkg/order_c_test.go',
      'docs/order.md', 'docs/guide/order.md', 'docs/notes/order.md',
    ];
    const sim = run(city(paths));
    const b = paths.map((_, i) => sim.buildings.get(i)!);
    expect(b.slice(1, 4).map((x) => x.slot)).toEqual([1, 2, 3]);
    expect(b[4].annex).toBe(false);               // the fourth test stands on a lot of its own, on the same street
    expect(b[4].lot.district).toBe(b[0].lot.district);
    expect(b.slice(5, 7).map((x) => x.slot)).toEqual([4, 5]);
    expect(b[7].annex).toBe(false);               // the third doc is a park, on the street of the file it names
    expect(b[7].lot.district).toBe(b[0].lot.district);
  });

  it('builds a doc that shares one word with the code on that code\'s street, as a park of its own', () => {
    const sim = run(city(['internal/fees/fee_rules.go', 'docs/fee-tier-formula.md', 'docs/architecture.md']));
    const [src, doc, loose] = [0, 1, 2].map((i) => sim.buildings.get(i)!);
    expect(doc.annex).toBe(false);                       // one shared word: not a claim about fee_rules.go
    expect(doc.lot.district).toBe(src.lot.district);     // but it stands in the same district
    expect(sim.districts[loose.lot.district].name).toBe('docs');
  });

  it('prefers the street of the rarer word', () => {
    const paths = ['a/merchant.go', 'a/merchant_list.go', 'a/merchant_keys.go', 'b/blacklist.go', 'docs/merchant-address-blacklist-notes.md'];
    const sim = run(city(paths));
    expect(sim.buildings.get(4)!.lot.district).toBe(sim.buildings.get(3)!.lot.district);
  });

  it('leaves a test beside its code on its own street', () => {
    const sim = run(city(['pkg/auth/token.go', 'internal/ledger/entry.go', 'pkg/auth/ledger_replay_test.go']));
    expect(sim.buildings.get(2)!.lot.district).toBe(sim.buildings.get(0)!.lot.district);
  });

  it('tries the next best match when the best has no room', () => {
    const paths = ['a/merchant_profile.go', 'b/merchant_profile.go', 't/merchant_profile_1_test.go', 't/merchant_profile_2_test.go', 't/merchant_profile_3_test.go', 't/merchant_profile_4_test.go'];
    const sim = run(city(paths));
    const lots = paths.map((_, i) => sim.buildings.get(i)!.lot);
    expect(lots.slice(2, 5)).toEqual([lots[0], lots[0], lots[0]]);
    expect(lots[5]).toEqual(lots[1]);
  });

  it('only pairs with a file that stands at that moment, and never moves afterwards', () => {
    // the doc arrives a day before the source it names
    const c = city(['docs/coin-flags.md', 'pkg/coin_flags.go'], [[0], [1]]);
    const before = run({ ...c, commits: c.commits.slice(0, 1) }).buildings.get(0)!.lot;
    const sim = run(c);
    expect(sim.buildings.get(0)!.annex).toBe(false);
    expect(sim.districts[sim.buildings.get(0)!.lot.district].name).toBe('docs');
    expect(sim.buildings.get(0)!.lot).toEqual(before);
  });

  it('frees the slot when the test is deleted', () => {
    const c = city(['pkg/order.go', 'pkg/order_test.go', 'pkg/order_x_test.go']);
    c.commits.push([T0 + 86_400, 0, 'd', [[1, 'D', 0, 40]]]);
    c.paths.push('pkg/order_y_test.go');
    c.commits.push([T0 + 2 * 86_400, 0, 'e', [[3, 'A', 40, 0]]]);
    const sim = run(c);
    expect(sim.buildings.has(1)).toBe(false);
    expect(sim.buildings.get(2)!.slot).toBe(2);
    expect(sim.buildings.get(3)!.slot).toBe(1); // the vacated shed is reused
  });

  it('leaves the root README and other root docs where they were', () => {
    const sim = run(city(['README.md', 'CHANGELOG.md', 'pkg/changelog.go']));
    expect(sim.buildings.get(0)!.lot).toMatchObject({ bx: 0, bz: 0, x: 1, z: 1 });
    expect(sim.buildings.get(1)!.annex).toBe(false);
  });

  it('can be told to pair only a test next to its source', () => {
    const paths = ['internal/usecases/merchant_profile.go', 'tests/merchant_profile_test.go', 'docs/merchant-profile.md', 'internal/usecases/merchant_profile_test.go'];
    const sim = run(city(paths), { pairByName: false });
    expect([1, 2, 3].map((i) => sim.buildings.get(i)!.annex)).toEqual([false, false, true]);
  });
});
