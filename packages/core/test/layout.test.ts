import { describe, expect, it } from 'vitest';
import {
  Sim, allocLot, createLayout, defaultRules, isCivic, lotKey, releaseLot, spiral,
  type Change, type CityJson, type Commit, type Op,
} from '../src/index.ts';

/** Small deterministic PRNG so the "random" history is the same on every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A messy but valid history: adds, edits, deletes and renames across many directories. */
function randomCity(seed: number, commitCount: number): CityJson {
  const rnd = mulberry32(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
  const tops = ['', 'cmd', 'internal', 'pkg', 'web', 'docs', 'deploy'];
  const subs = ['', 'user', 'order', 'auth', 'ui'];
  const exts = ['.go', '.ts', '_test.go', '.md', '.yaml', '.sql', '.png'];

  const paths: string[] = [];
  const index = new Map<string, number>();
  const idx = (p: string): number => {
    let i = index.get(p);
    if (i === undefined) {
      i = paths.length;
      paths.push(p);
      index.set(p, i);
    }
    return i;
  };
  const newPath = (): string => {
    const top = pick(tops);
    const sub = top ? pick(subs) : '';
    return [top, sub, `f${Math.floor(rnd() * 400)}${pick(exts)}`].filter(Boolean).join('/');
  };

  const live = new Set<string>();
  const commits: Commit[] = [];
  let time = 1_600_000_000;
  for (let c = 0; c < commitCount; c++) {
    time += Math.floor(rnd() * 5 * 86_400);
    const changes: Change[] = [];
    const used = new Set<string>();
    const n = 1 + Math.floor(rnd() * 6);
    for (let k = 0; k < n; k++) {
      const roll = rnd();
      const existing = [...live].filter((p) => !used.has(p));
      if (roll < 0.45 || existing.length === 0) {
        const p = newPath();
        if (live.has(p) || used.has(p)) continue;
        live.add(p);
        used.add(p);
        changes.push([idx(p), 'A', Math.floor(rnd() * 1500), 0]);
      } else if (roll < 0.75) {
        const p = pick(existing);
        used.add(p);
        changes.push([idx(p), 'M', Math.floor(rnd() * 600), Math.floor(rnd() * 300)]);
      } else if (roll < 0.88) {
        const p = pick(existing);
        used.add(p);
        live.delete(p);
        changes.push([idx(p), 'D', 0, 0]);
      } else {
        const p = pick(existing);
        const q = newPath();
        if (live.has(q) || used.has(q)) continue;
        used.add(p);
        used.add(q);
        live.delete(p);
        live.add(q);
        changes.push([idx(p), 'R', Math.floor(rnd() * 20), Math.floor(rnd() * 20), idx(q)]);
      }
    }
    if (changes.length > 0) commits.push([time, Math.floor(rnd() * 5), c.toString(16).padStart(7, '0'), changes]);
  }
  return {
    version: 1,
    repo: { name: 'test/random', head: '0000000', generatedAt: 0 },
    authors: ['a', 'b', 'c', 'd', 'e'],
    paths,
    commits,
    tags: [],
  };
}

function runAll(city: CityJson): Op[][] {
  const sim = new Sim(city, { snapshotEvery: 50 });
  const all: Op[][] = [];
  while (sim.cursor < sim.length) all.push(sim.step());
  return all;
}

describe('spiral', () => {
  it('starts at the centre and never repeats a cell', () => {
    expect(spiral(0)).toEqual([0, 0]);
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) seen.add(spiral(i).join(','));
    expect(seen.size).toBe(400);
    // the first 9 cells are exactly the 3x3 square around the centre
    const first9 = Array.from({ length: 9 }, (_, i) => spiral(i));
    expect(first9.every(([x, z]) => Math.abs(x) <= 1 && Math.abs(z) <= 1)).toBe(true);
  });
});

describe('a very large directory', () => {
  it('hands out lots in the same order as a search from the start would, and reuses a vacated lot first', () => {
    // the shortcut in allocLot must not change which lot a file gets
    const fast = createLayout();
    const slow = createLayout();
    const lots: string[] = [];
    for (let i = 0; i < 600; i++) {
      const a = allocLot(fast, defaultRules, `src/big/f${i}.ts`, i);
      for (const d of slow.districts) d.full = {}; // no shortcut: search from the first segment every time
      const b = allocLot(slow, defaultRules, `src/big/f${i}.ts`, i);
      expect(a).toEqual(b);
      lots.push(lotKey(a));
    }
    expect(new Set(lots).size).toBe(600);

    // give back an early lot and a late one: the next two files take them, earliest first
    const early = allocLot(createLayout(), defaultRules, 'src/big/f0.ts', 0);
    const [l7, l400] = [7, 400].map((i) => {
      const [bx, bz, x, z] = lots[i].split(',').map(Number);
      return { ...early, bx, bz, x, z };
    });
    releaseLot(fast, l400, 400);
    releaseLot(fast, l7, 7);
    expect(lotKey(allocLot(fast, defaultRules, 'src/big/new1.ts', 1000))).toBe(lots[7]);
    expect(lotKey(allocLot(fast, defaultRules, 'src/big/new2.ts', 1001))).toBe(lots[400]);
  });

  it('places twenty thousand files in well under a second', () => {
    const state = createLayout();
    const t0 = performance.now();
    for (let i = 0; i < 20_000; i++) allocLot(state, defaultRules, `src/vs/f${i}.ts`, i);
    expect(performance.now() - t0).toBeLessThan(1500); // it took over six seconds before the shortcut
  });
});

describe('land allocation invariants', () => {
  const city = randomCity(42, 1200);

  it('never moves a lot once it is handed out, and never double-books one', () => {
    const sim = new Sim(city);
    const lotOf = new Map<number, string>();
    let checked = 0;
    const problems: string[] = [];

    while (sim.cursor < sim.length) {
      const ops = sim.step();
      for (const op of ops) {
        if (op.t === 'build') lotOf.set(op.file, lotKey(op.lot));
        if (op.t === 'demolish') lotOf.delete(op.file);
        if (op.t === 'rename') {
          lotOf.set(op.to, lotOf.get(op.file)!);
          lotOf.delete(op.file);
        }
      }

      // Plain checks collected into one list: a million expect() calls would dominate the run time.
      // a lot holds one building and a few annexes, each in a slot of its own
      const taken = new Set<string>();
      for (const b of sim.buildings.values()) {
        const key = lotKey(b.lot);
        if (lotOf.get(b.path) !== key) problems.push(`commit ${sim.cursor}: file ${b.path} moved to ${key}`);
        const place = `${key}#${b.slot}`;
        if (taken.has(place)) problems.push(`commit ${sim.cursor}: slot ${place} is double-booked`);
        taken.add(place);
        if (b.annex !== b.slot > 0) problems.push(`commit ${sim.cursor}: file ${b.path} has slot ${b.slot} but annex ${b.annex}`);
        if (b.lot.x < 0 || b.lot.x >= 6 || b.lot.z < 0 || b.lot.z >= 6) problems.push(`lot ${key} is outside its block`);
        checked++;
      }
      if (lotOf.size !== sim.buildings.size) problems.push(`commit ${sim.cursor}: ops and state disagree on what stands`);
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(10_000);
  });

  it('keeps the root district on the centre block and gives every block one owner', () => {
    const sim = new Sim(city);
    sim.seek(sim.length);
    expect(sim.districts[0].name).toBe('');
    expect(sim.districts[0].blocks[0]).toEqual([0, 0]);
    const owners = new Map<string, number>();
    sim.districts.forEach((d, i) => {
      for (const b of d.blocks) {
        expect(owners.has(b.join(','))).toBe(false);
        owners.set(b.join(','), i);
      }
    });
    const civic = new Set<string>();
    for (const b of sim.buildings.values()) {
      const block = `${b.lot.bx},${b.lot.bz}`;
      if (isCivic(sim.rules, b.lot)) {
        // public buildings: one per block, wherever the block is and whoever owns the rest of it
        if (!b.annex) {
          expect(civic.has(block), `block ${block} has two civic buildings`).toBe(false);
          civic.add(block);
        }
        expect(city.paths[b.path].includes('/')).toBe(false);
      } else {
        expect(owners.get(block)).toBe(b.lot.district);
      }
    }
    expect(civic.size).toBeGreaterThan(3);
  });

  it('is deterministic: two runs give identical ops', () => {
    expect(JSON.stringify(runAll(city))).toBe(JSON.stringify(runAll(city)));
  });

  it('seek lands on the same city as stepping there, forwards and backwards', () => {
    const state = (s: Sim): string =>
      JSON.stringify([...s.buildings.values()].sort((a, b) => a.path - b.path));

    const stepped = new Sim(city, { snapshotEvery: 50 });
    const expected = new Map<number, string>();
    const targets = [0, 1, 49, 50, 51, 333, 700, stepped.length];
    while (stepped.cursor < stepped.length) {
      if (targets.includes(stepped.cursor)) expected.set(stepped.cursor, state(stepped));
      stepped.step();
    }
    expected.set(stepped.length, state(stepped));

    const seeker = new Sim(city, { snapshotEvery: 50 });
    for (const t of [700, 333, stepped.length, 51, 50, 49, 1, 0, 700]) {
      seeker.seek(t);
      expect(seeker.cursor).toBe(t);
      expect(state(seeker)).toBe(expected.get(t));
    }
  });
});
