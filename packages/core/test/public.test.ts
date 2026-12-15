import { describe, expect, it } from 'vitest';
import { Sim, defaultRules, planAmenities, planPublic, publicKind, publicSquare, type CityJson } from '../src/index.ts';

const T0 = 1_700_000_000;

/** one commit adding `count` source files to one directory */
function district(count: number): CityJson {
  const paths = Array.from({ length: count }, (_, i) => `internal/f${i}.go`);
  return {
    version: 1, repo: { name: 'test/public', head: 'abc1234', generatedAt: 0 }, authors: ['Ann'], tags: [],
    paths, commits: [[T0, 0, 'a', paths.map((_, i) => [i, 'A', 10, 0] as [number, 'A', number, number])]],
  };
}

describe('publicSquare', () => {
  it('sets a square aside about every hundred lots', () => {
    const blocks = Array.from({ length: 40 }, (_, i) => i).filter((i) => publicSquare(defaultRules, i) > 0);
    expect(blocks).toEqual([6, 12, 18, 25, 31, 37]);
    expect(blocks.map((i) => publicSquare(defaultRules, i))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(publicSquare(defaultRules, 0)).toBe(0);
  });

  it('can be turned off', () => {
    expect(publicSquare({ ...defaultRules, publicFiles: 0 }, 6)).toBe(0);
  });

  it('names every third a library and every tenth a landmark', () => {
    expect([1, 2, 3, 4, 6, 9, 10, 20].map(publicKind)).toEqual(['school', 'school', 'library', 'school', 'library', 'library', 'landmark', 'landmark']);
  });
});

describe('public buildings in a growing district', () => {
  const lo = defaultRules.blockLots / 2 - 1;
  const inMiddle = (x: number, z: number): boolean => x >= lo && x <= lo + 1 && z >= lo && z <= lo + 1;

  it('keeps the middle of the square block free of files', () => {
    const sim = new Sim(district(160));
    sim.step();
    const blocks = sim.districts[1].blocks;
    expect(blocks.length).toBeGreaterThan(7);
    const [sx, sz] = blocks[6];
    const there = [...sim.buildings.values()].filter((b) => b.lot.bx === sx && b.lot.bz === sz);
    expect(there.length).toBe(11); // 16 lots less the civic corner and the four in the middle
    expect(there.some((b) => inMiddle(b.lot.x, b.lot.z))).toBe(false);
    expect(sim.buildings.size).toBe(160); // nobody was left without a lot
  });

  it('has the land ready before the building is earned', () => {
    for (const count of [99, 100, 101, 215, 300, 420]) {
      const sim = new Sim(district(count));
      sim.step();
      const built = planPublic(sim.rules, sim.districts, (d) => (d === 1 ? count : 0)).filter((p) => p.built);
      expect(built.length, `${count} files`).toBe(Math.floor(count / 100));
      expect(built.map((p) => p.ordinal)).toEqual(built.map((_, i) => i + 1));
    }
  });

  it('builds a school first and a library third, on the block the square was set aside in', () => {
    const sim = new Sim(district(320));
    sim.step();
    const plan = planPublic(sim.rules, sim.districts, () => 320);
    expect(plan.filter((p) => p.built).map((p) => p.kind)).toEqual(['school', 'school', 'library']);
    expect([plan[0].bx, plan[0].bz]).toEqual(sim.districts[1].blocks[6]);
    // a square whose turn has not come is known but not built
    expect(planPublic(sim.rules, sim.districts, () => 150).map((p) => p.built)).toEqual([true, false, false]);
  });

  it('leaves the town square alone and can be switched off', () => {
    const sim = new Sim(district(320), { publicFiles: 0 });
    sim.step();
    expect(planPublic(sim.rules, sim.districts, () => 320)).toEqual([]);
    const blocks = Array.from({ length: 8 }, (_, i) => [i, 0] as [number, number]);
    expect(planPublic(defaultRules, [{ blocks }], () => 999).some((p) => p.bx === 0 && p.bz === 0)).toBe(false);
  });

  it('counts a block with a square as smaller when judging how full a neighbourhood is', () => {
    const full = { bx: 2, bz: 2, files: 9, parks: 0, civicTaken: false };
    expect(planAmenities(defaultRules, [full])).toEqual([]);                    // 9 of 15
    expect(planAmenities(defaultRules, [{ ...full, reserved: 4 }])).toHaveLength(1); // 9 of 11
  });
});
