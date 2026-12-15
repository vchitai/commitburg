import { describe, expect, it } from 'vitest';
import { Sim, authorSlots, type CityJson, type Op } from '../src/index.ts';

const DAY = 86_400;
const T0 = 1_700_000_000;

function city(partial: Pick<CityJson, 'paths' | 'commits'> & Partial<CityJson>): CityJson {
  return {
    version: 1,
    repo: { name: 'test/hand', head: 'abc1234', generatedAt: 0 },
    authors: ['Ann', 'Bob', 'dependabot[bot]'],
    tags: [],
    ...partial,
  };
}

const kinds = (ops: Op[]): string[] => ops.map((o) => o.t);

describe('Sim', () => {
  it('builds, grows floor by floor, and records who built each floor', () => {
    const sim = new Sim(city({
      paths: ['cmd/main.go'],
      commits: [
        [T0, 0, 'a', [[0, 'A', 160, 0]]],           // tier 3, 3 floors, all Ann
        [T0 + DAY, 1, 'b', [[0, 'M', 130, 0]]],     // 290 lines -> 4 floors, top one Bob
        [T0 + 2 * DAY, 0, 'c', [[0, 'M', 0, 100]]], // 190 lines -> back to 3 floors
      ],
    }));

    const first = sim.step();
    expect(first[0]).toMatchObject({ t: 'build', file: 0, group: 'code', tier: 3, floors: 3, by: 0, annex: false });
    expect(first[0].t === 'build' && first[0].lot).toMatchObject({ x: 0, z: 0 });
    expect(sim.buildings.get(0)!.floorAuthors).toEqual([0, 0, 0]);

    expect(sim.step()).toContainEqual({ t: 'floors', file: 0, floors: 4, by: 1 });
    expect(sim.buildings.get(0)!.floorAuthors).toEqual([0, 0, 0, 1]);

    sim.step();
    expect(sim.buildings.get(0)!.floorAuthors).toEqual([0, 0, 0]);
    expect(sim.buildings.get(0)!.lines).toBe(190);
  });

  it('puts a test file on the lot of the file it tests', () => {
    const sim = new Sim(city({
      paths: ['pkg/foo.go', 'pkg/foo_test.go', 'pkg/bar_test.go'],
      commits: [[T0, 0, 'a', [[0, 'A', 50, 0], [1, 'A', 40, 0], [2, 'A', 10, 0]]]],
    }));
    sim.step();
    const [foo, fooTest, barTest] = [0, 1, 2].map((i) => sim.buildings.get(i)!);
    expect(fooTest.annex).toBe(true);
    expect(fooTest.lot).toEqual(foo.lot);
    expect(barTest.annex).toBe(false); // nothing to pair with, so it gets a lot of its own
    expect(barTest.lot).not.toEqual(foo.lot);
  });

  it('keeps the lot on a rename inside a directory and rebuilds on a move', () => {
    const sim = new Sim(city({
      paths: ['pkg/a.go', 'pkg/b.go', 'web/b.go'],
      commits: [
        [T0, 0, 'a', [[0, 'A', 50, 0]]],
        [T0 + DAY, 0, 'b', [[0, 'R', 5, 0, 1]]],
        [T0 + 2 * DAY, 1, 'c', [[1, 'R', 0, 0, 2]]],
      ],
    }));
    sim.step();
    const lot = sim.buildings.get(0)!.lot;

    expect(kinds(sim.step())).toEqual(['rename']);
    expect(sim.buildings.has(0)).toBe(false);
    expect(sim.buildings.get(1)!.lot).toEqual(lot);
    expect(sim.buildings.get(1)!.lines).toBe(55);

    const moved = sim.step();
    // third commit on this file within 30 days, so it also turns into a construction site
    expect(kinds(moved)).toEqual(['demolish', 'build', 'status', 'move']);
    expect(sim.buildings.get(2)!.lot.district).not.toBe(lot.district);
    expect(sim.buildings.get(2)!.lines).toBe(55);
    expect(sim.demolished).toBe(0);
  });

  it('reuses the lot of a deleted file before claiming new land', () => {
    const sim = new Sim(city({
      paths: ['pkg/a.go', 'pkg/b.go', 'pkg/c.go'],
      commits: [
        [T0, 0, 'a', [[0, 'A', 10, 0], [1, 'A', 10, 0]]],
        [T0 + DAY, 0, 'b', [[0, 'D', 0, 0]]],
        [T0 + 2 * DAY, 0, 'c', [[2, 'A', 10, 0]]],
      ],
    }));
    sim.step();
    const freed = sim.buildings.get(0)!.lot;
    sim.step();
    expect(sim.demolished).toBe(1);
    sim.step();
    expect(sim.buildings.get(2)!.lot).toEqual(freed);
  });

  it('marks busy files as under construction, then normal, then abandoned', () => {
    const sim = new Sim(city({
      paths: ['pkg/a.go', 'pkg/z.go'],
      commits: [
        [T0, 0, 'a', [[0, 'A', 10, 0]]],
        [T0 + DAY, 0, 'b', [[0, 'M', 1, 0]]],
        [T0 + 2 * DAY, 0, 'c', [[0, 'M', 1, 0]]],        // third commit within 30 days
        [T0 + 40 * DAY, 0, 'd', [[1, 'A', 1, 0]]],       // a.go has gone quiet
        [T0 + 800 * DAY, 0, 'e', [[1, 'M', 1, 0]]],      // a.go untouched for over 730 days
      ],
    }));
    sim.step();
    sim.step();
    expect(sim.step()).toContainEqual({ t: 'status', file: 0, status: 'construction' });
    expect(sim.step()).toContainEqual({ t: 'status', file: 0, status: 'normal' });
    expect(sim.step()).toContainEqual({ t: 'status', file: 0, status: 'abandoned' });
    expect(sim.buildings.get(1)!.status).toBe('normal');
  });

  it('sends vehicles between districts changed together, but not for bots', () => {
    const paths = ['cmd/a.go', 'pkg/b.go', 'web/c.ts', 'docs/d.md', 'README.md'];
    const all: [number, 'A', number, number][] = paths.map((_, i) => [i, 'A', 10, 0]);
    const human = new Sim(city({ paths, commits: [[T0, 0, 'a', all]] }));
    const vehicles = human.step().filter((o) => o.t === 'vehicle');
    expect(vehicles).toHaveLength(3); // capped per commit
    expect(vehicles.every((v) => v.t === 'vehicle' && v.author === 0 && v.from !== v.to)).toBe(true);
    // each drives from a building the commit changed to another it changed, not from the middle of a district
    const lots = [...human.buildings.values()].map((b) => b.lot);
    for (const v of vehicles) {
      if (v.t !== 'vehicle') continue;
      expect(lots).toContainEqual(v.fromLot);
      expect(lots).toContainEqual(v.toLot);
      expect(v.fromLot.district).toBe(v.from);
      expect(v.toLot.district).toBe(v.to);
    }

    // three districts make three trips, two of them touching district a:
    // its cars use different buildings the commit changed there
    const many = ['a/x/1.go', 'a/y/2.go', 'a/z/3.go', 'b/1.go', 'c/1.go'];
    const spread = new Sim(city({ paths: many, commits: [[T0, 0, 'a', many.map((_, i) => [i, 'A', 10, 0] as [number, 'A', number, number])]] }));
    const trips = spread.step().filter((o) => o.t === 'vehicle');
    const a = spread.buildings.get(0)!.lot.district;
    const fromA = trips.flatMap((v) => (v.t !== 'vehicle' ? [] : v.from === a ? [v.fromLot] : v.to === a ? [v.toLot] : []));
    expect(fromA).toHaveLength(2);
    expect(fromA[0]).not.toEqual(fromA[1]);

    const bot = new Sim(city({ paths, commits: [[T0, 2, 'a', all]] }));
    expect(bot.step().filter((o) => o.t === 'vehicle')).toHaveLength(0);
  });

  it('builds giant commits without vehicles or construction status', () => {
    const paths = Array.from({ length: 520 }, (_, i) => `${i % 2 ? 'a' : 'b'}/f${i}.go`);
    const giant: [number, 'A', number, number][] = paths.map((_, i) => [i, 'A', 10, 0]);
    const sim = new Sim(city({ paths, commits: [[T0, 0, 'a', giant]] }));
    const ops = sim.step();
    expect(ops.filter((o) => o.t === 'build')).toHaveLength(520);
    expect(ops.some((o) => o.t === 'vehicle')).toBe(false);
    expect(sim.buildings.get(0)!.touches).toEqual([]);
  });

  it('spreads root-level public files over the civic lots of different blocks', () => {
    const paths = ['README.md', 'LICENSE', 'package.json', '.gitignore', 'Dockerfile', 'main.go', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'];
    const all: [number, 'A', number, number][] = paths.map((_, i) => [i, 'A', 10, 0]);
    const sim = new Sim(city({ paths, commits: [[T0, 0, 'a', all]] }));
    sim.step();
    const lot = (i: number) => sim.buildings.get(i)!.lot;
    // the README is the town hall, on the square in the middle of the centre block
    expect(lot(0)).toMatchObject({ bx: 0, bz: 0, x: 1, z: 1 });
    const blocks = [1, 2, 3, 4].map((i) => `${lot(i).bx},${lot(i).bz}`);
    expect(new Set(blocks).size).toBe(4);        // four public files, four different blocks
    expect(blocks[0]).toBe('0,0');               // the first one takes the centre
    expect([1, 2, 3, 4].every((i) => lot(i).x === 3 && lot(i).z === 3)).toBe(true);
    expect(lot(5)).toMatchObject({ bx: 0, bz: 0, x: 0, z: 0 }); // root code still lives in the centre block
    // a district never builds on the civic corner of its own block
    expect([6, 7, 8, 9].some((i) => lot(i).x === 3 && lot(i).z === 3)).toBe(false);
  });

  it('can be told to keep root files together', () => {
    const paths = ['README.md', 'LICENSE'];
    const sim = new Sim(city({ paths, commits: [[T0, 0, 'a', [[0, 'A', 1, 0], [1, 'A', 1, 0]]]] }), { civicLots: false, townSquare: false });
    sim.step();
    expect(sim.buildings.get(1)!.lot).toMatchObject({ bx: 0, bz: 0, x: 1, z: 0 });
  });

  it('keeps the town square clear of everything but the town hall', () => {
    const paths = ['README.md', 'README.rst', ...Array.from({ length: 30 }, (_, i) => `f${i}.go`)];
    const all: [number, 'A', number, number][] = paths.map((_, i) => [i, 'A', 10, 0]);
    const sim = new Sim(city({ paths, commits: [[T0, 0, 'a', all]] }));
    sim.step();
    const onSquare = [...sim.buildings.values()].filter((b) => b.lot.bx === 0 && b.lot.bz === 0 && [1, 2].includes(b.lot.x) && [1, 2].includes(b.lot.z));
    expect(onSquare.map((b) => paths[b.path])).toEqual(['README.md']);
    expect(sim.buildings.get(1)!.lot).toMatchObject({ x: 3, z: 3 }); // a second README is an ordinary public file
    expect(sim.buildings.size).toBe(32);                                // 30 root code files all found a lot
  });

  it('treats what the generator flagged as machine-written, whatever the name says', () => {
    const paths = ['pkg/types.d.ts', 'pkg/hand.ts', 'pkg/api.pb.go'];
    const all: [number, 'A', number, number][] = paths.map((_, i) => [i, 'A', 5000, 0]);
    const sim = new Sim(city({ paths, commits: [[T0, 0, 'a', all]], generated: [0] }));
    sim.step();
    expect([0, 1, 2].map((i) => sim.buildings.get(i)!.group)).toEqual(['generated', 'code', 'generated']);
    // 5,000 machine-written lines do not make a 14-storey tower
    expect(sim.buildings.get(0)!.floors).toBe(1);
    expect(sim.buildings.get(0)!.floorAuthors).toEqual([]);
    expect(sim.buildings.get(1)!.floors).toBeGreaterThan(10);
  });

  it('announces tags as landmarks when their time comes', () => {
    const sim = new Sim(city({
      paths: ['a.go'],
      commits: [[T0, 0, 'a', [[0, 'A', 1, 0]]], [T0 + 10 * DAY, 0, 'b', [[0, 'M', 1, 0]]]],
      tags: [[T0 + 5 * DAY, 'v1.0.0']],
    }));
    expect(sim.step().some((o) => o.t === 'landmark')).toBe(false);
    expect(sim.step()).toContainEqual({ t: 'landmark', tag: 'v1.0.0' });
  });

  it('skips ignored paths and files that drop to zero lines stay standing', () => {
    const sim = new Sim(city({
      paths: ['vendor/x.go', 'a.go'],
      commits: [[T0, 0, 'a', [[0, 'A', 10, 0], [1, 'A', 5, 0]]], [T0 + DAY, 0, 'b', [[1, 'M', 0, 50]]]],
    }));
    sim.step();
    expect(sim.buildings.has(0)).toBe(false);
    sim.step();
    expect(sim.buildings.get(1)!.lines).toBe(0);
  });

  it('gives the busiest authors their own colour slot', () => {
    const c = city({
      paths: ['a.go'],
      commits: [
        [T0, 1, 'a', [[0, 'A', 1, 0]]],
        [T0 + 1, 1, 'b', [[0, 'M', 1, 0]]],
        [T0 + 2, 0, 'c', [[0, 'M', 1, 0]]],
      ],
    });
    expect(authorSlots(c)).toEqual([1, 0, 11]); // Bob most commits, the bot none -> grey
  });
});
