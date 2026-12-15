import { describe, expect, it } from 'vitest';
import { Streets, mergePlan } from '../src/streets.ts';

/** a square of blocks from (-n, -n) to (n, n), all in one district unless `district` says otherwise */
function field(n: number, district: (bx: number, bz: number) => number = () => 0): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let bx = -n; bx <= n; bx++) for (let bz = -n; bz <= n; bz++) out.push([bx, bz, district(bx, bz)]);
  return out;
}

describe('mergePlan', () => {
  it('is the same whatever order the blocks arrive in', () => {
    const blocks = field(6);
    const a = mergePlan(blocks);
    const b = mergePlan([...blocks].reverse());
    expect([...a].sort()).toEqual([...b].sort());
  });

  it('joins some blocks and leaves some alone', () => {
    const merged = mergePlan(field(6));
    expect(merged.size).toBeGreaterThan(10);
    expect([...merged].some((k) => k.startsWith('h:'))).toBe(true);
    expect([...merged].some((k) => k.startsWith('v:'))).toBe(true);
    // 13 x 13 blocks have 312 shared edges; most must stay roads
    expect(merged.size).toBeLessThan(160);
  });

  it('never joins blocks of different districts', () => {
    const district = (bx: number, bz: number): number => (((bx * 7 + bz * 13) % 3) + 3) % 3;
    const owner = new Map(field(6, district).map(([bx, bz, d]) => [`${bx},${bz}`, d]));
    for (const k of mergePlan(field(6, district))) {
      const [bx, bz] = k.slice(2).split(',').map(Number);
      const other = k[0] === 'h' ? `${bx + 1},${bz}` : `${bx},${bz + 1}`;
      expect(owner.get(other)).toBe(owner.get(`${bx},${bz}`));
    }
  });

  it('never joins a block with one that was not claimed', () => {
    for (const k of mergePlan([[0, 0, 0], [5, 5, 0], [-4, 2, 0]])) throw new Error(`unexpected join ${k}`);
  });

  it('only joins inside one 2x2 cell, so joined blocks are pairs or quads', () => {
    for (const k of mergePlan(field(8))) {
      const [bx, bz] = k.slice(2).split(',').map(Number);
      // the partner is the +x or +z neighbour, so the first block sits on an even coordinate on that axis
      expect(Math.abs(k[0] === 'h' ? bx : bz) % 2).toBe(0);
    }
  });
});

describe('Streets', () => {
  it('rings a lone block with road and bends at its corners', () => {
    const s = new Streets();
    expect(s.add(0, 0)).toBe(true);
    expect(s.add(0, 0)).toBe(false);
    expect(s.segment('h', 0, 0)).toBe('road');
    expect(s.segment('h', 0, 1)).toBe('road');
    expect(s.segment('v', 0, 0)).toBe('road');
    expect(s.segment('v', 1, 0)).toBe('road');
    expect(s.segment('h', 1, 0)).toBe('none');
    expect(s.arms(0, 0)).toEqual([true, false, true, false]);
    expect(s.arms(1, 1)).toEqual([false, true, false, true]);
  });

  it('turns the road between two joined blocks into a walk once both are built', () => {
    const s = new Streets(new Set(['h:0,0']));
    s.add(0, 0);
    expect(s.segment('v', 1, 0)).toBe('road');
    s.add(1, 0);
    expect(s.segment('v', 1, 0)).toBe('walk');
    // the corners at either end of the walk become straight road
    expect(s.arms(1, 0)).toEqual([true, true, false, false]);
    expect(s.arms(1, 1)).toEqual([true, true, false, false]);
  });

  it('leaves a plaza in the middle of four joined blocks', () => {
    const s = new Streets(new Set(['h:0,0', 'h:0,1', 'v:0,0', 'v:1,0']));
    for (const [bx, bz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s.add(bx, bz);
    expect(s.arms(1, 1)).toEqual([false, false, false, false]);
    expect(s.isPlaza(1, 1)).toBe(true);
    expect(s.isPlaza(0, 0)).toBe(false);
    expect(s.isPlaza(9, 9)).toBe(false);
  });

  it('routes along roads and around walks', () => {
    const s = new Streets(new Set(['h:0,0']));
    s.add(0, 0);
    s.add(1, 0);
    s.add(2, 0);
    const path = s.route([0, 0], [2, 0])!;
    expect(path[0]).toEqual([1, 1]);
    for (let n = 1; n < path.length; n++) {
      const [ai, aj] = path[n - 1];
      const [bi, bj] = path[n];
      expect(Math.abs(ai - bi) + Math.abs(aj - bj)).toBe(1);
      const seg = aj === bj ? s.segment('h', Math.min(ai, bi), aj) : s.segment('v', ai, Math.min(aj, bj));
      expect(seg).toBe('road');
    }
    const last = path[path.length - 1];
    expect(last[0] === 2 || last[0] === 3).toBe(true);
  });

  it('starts from a corner that has a road when the usual one is a plaza', () => {
    const s = new Streets(new Set(['h:0,0', 'h:0,1', 'v:0,0', 'v:1,0']));
    for (const [bx, bz] of [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]]) s.add(bx, bz);
    const path = s.route([0, 0], [2, 0])!;
    expect(path[0]).not.toEqual([1, 1]);
    expect(path.length).toBeGreaterThan(1);
  });

  it('finds the road beside a lot: the nearest side of the block', () => {
    const s = new Streets();
    s.add(0, 0);
    expect(s.kerb(0, 0, 1, 0, 4)).toMatchObject({ dir: 'h', i: 0, j: 0, out: [0, -1] });
    expect(s.kerb(0, 0, 2, 3, 4)).toMatchObject({ dir: 'h', i: 0, j: 1, out: [0, 1] });
    expect(s.kerb(0, 0, 0, 2, 4)).toMatchObject({ dir: 'v', i: 0, j: 0, out: [-1, 0] });
    expect(s.kerb(0, 0, 3, 1, 4)).toMatchObject({ dir: 'v', i: 1, j: 0, out: [1, 0] });
    expect(s.kerb(7, 7, 0, 0, 4)).toBeNull(); // nothing built there, so no road
  });

  it('skips a side where the road gave way to a walk', () => {
    const s = new Streets(new Set(['h:0,0']));
    s.add(0, 0);
    s.add(1, 0);
    // the east side of block 0,0 is the walk to block 1,0: the lot there uses another side
    const kerb = s.kerb(0, 0, 3, 1, 4)!;
    expect(s.segment(kerb.dir, kerb.i, kerb.j)).toBe('road');
    expect(kerb.out).toEqual([0, -1]);
  });

  it('drives between two kerbs by road, and needs no corner along one stretch', () => {
    const s = new Streets();
    s.add(0, 0);
    s.add(1, 0);
    s.add(1, 1);
    const north = s.kerb(0, 0, 1, 0, 4)!;
    expect(s.between(north, s.kerb(0, 0, 2, 0, 4)!)).toEqual([]);
    // the road between blocks 0,0 and 1,0 is one stretch, whichever block the lot is in
    expect(s.between(s.kerb(0, 0, 3, 1, 4)!, s.kerb(1, 0, 0, 2, 4)!)).toEqual([]);

    const path = s.between(north, s.kerb(1, 1, 2, 3, 4)!)!;
    expect([[0, 0], [1, 0]]).toContainEqual(path[0]);           // leaves by an end of its own stretch
    expect([[1, 2], [2, 2]]).toContainEqual(path[path.length - 1]); // arrives at an end of the other
    for (let n = 1; n < path.length; n++) {
      const [ai, aj] = path[n - 1];
      const [bi, bj] = path[n];
      expect(Math.abs(ai - bi) + Math.abs(aj - bj)).toBe(1);
      expect(aj === bj ? s.segment('h', Math.min(ai, bi), aj) : s.segment('v', ai, Math.min(aj, bj))).toBe('road');
    }

    const far = new Streets();
    far.add(0, 0);
    far.add(5, 5);
    expect(far.between(far.kerb(0, 0, 0, 0, 4)!, far.kerb(5, 5, 0, 0, 4)!)).toBeNull();
  });

  it('gives no route between blocks that no road connects', () => {
    const s = new Streets();
    s.add(0, 0);
    s.add(5, 5);
    expect(s.route([0, 0], [5, 5])).toBeNull();
    expect(s.route([0, 0], [9, 9])).toBeNull();
  });

  it('forgets everything on clear', () => {
    const s = new Streets();
    s.add(0, 0);
    s.clear();
    expect(s.has(0, 0)).toBe(false);
    expect(s.segment('h', 0, 0)).toBe('none');
  });
});
