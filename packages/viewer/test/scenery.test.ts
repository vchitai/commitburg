import { describe, expect, it } from 'vitest';
import type { Arms } from '@commitburg/core';
import { shapeIsland } from '../src/scenery.ts';
import { tileFor } from '../src/streets.ts';

const QUARTER = Math.PI / 2;

describe('tileFor', () => {
  it('finds a tile for every way roads can leave a corner', () => {
    for (let bits = 1; bits < 16; bits++) {
      const arms = [bits & 1, bits & 2, bits & 4, bits & 8].map(Boolean) as Arms;
      expect(tileFor(arms), `arms ${arms}`).not.toBeNull();
    }
    expect(tileFor([false, false, false, false])).toBeNull();
  });

  it('uses the unrotated model where its openings already fit', () => {
    expect(tileFor([true, true, true, true])).toEqual(['road-crossroad', 0]);
    expect(tileFor([true, true, false, false])).toEqual(['road-straight', 0]);
    expect(tileFor([true, true, true, false])).toEqual(['road-intersection', 0]); // closed toward -z
    expect(tileFor([false, true, true, false])).toEqual(['road-bend', 0]);        // joins -x and +z
  });

  it('turns the model a quarter at a time: +x goes to -z, -z to -x', () => {
    expect(tileFor([false, false, true, true])).toEqual(['road-straight', QUARTER]);
    // a junction closed toward +x is the model, closed toward -z, turned three quarters
    expect(tileFor([false, true, true, true])).toEqual(['road-intersection', 3 * QUARTER]);
    // the bend joins -x and +z; one quarter on, it joins +z and +x
    expect(tileFor([true, false, true, false])).toEqual(['road-bend', QUARTER]);
    expect(tileFor([false, false, false, true])).toEqual(['road-end', QUARTER]);
  });
});

describe('shapeIsland', () => {
  const pitch = 7;
  const blocks: [number, number][] = [];
  for (let bx = -3; bx <= 3; bx++) for (let bz = -3; bz <= 3; bz++) blocks.push([bx, bz]);
  const island = shapeIsland(blocks, pitch);

  it('is flat under every block and a little beyond', () => {
    for (const [bx, bz] of blocks) {
      expect(island.height(bx * pitch, bz * pitch)).toBe(0);
      expect(island.height(bx * pitch + 3.4, bz * pitch - 3.4)).toBe(0);
    }
    expect(island.height(3 * pitch + 3.5 + 3, 0)).toBe(0);
    expect(island.distance(0, 0)).toBe(0);
    expect(island.distance(3 * pitch + 3.5 + 2, 0)).toBeCloseTo(2);
  });

  it('is under water at every edge of the mesh', () => {
    const sea = -0.42;
    for (let t = 0; t <= 1; t += 0.05) {
      const x = island.min[0] + t * (island.max[0] - island.min[0]);
      const z = island.min[1] + t * (island.max[1] - island.min[1]);
      for (const [px, pz] of [[x, island.min[1]], [x, island.max[1]], [island.min[0], z], [island.max[0], z]]) {
        expect(island.height(px, pz), `${px}, ${pz}`).toBeLessThan(sea - 2);
      }
    }
  });

  it('puts the mountains behind the city and leaves the front low', () => {
    let back = 0;
    let front = 0;
    for (let x = island.min[0]; x <= island.max[0]; x += 1.5) {
      for (let z = island.min[1]; z <= island.max[1]; z += 1.5) {
        const e = island.height(x, z);
        if (x + z < 0) back = Math.max(back, e);
        else front = Math.max(front, e);
      }
    }
    expect(back).toBeGreaterThan(island.peak * 0.5);
    expect(front).toBeLessThan(3);
  });

  it('gives the same land for the same blocks', () => {
    const again = shapeIsland([...blocks].reverse(), pitch);
    for (const [x, z] of [[30, 30], [-40, -35], [0, 60], [-70, 10]]) expect(again.height(x, z)).toBe(island.height(x, z));
  });

  /** the level of the sea, as the land's height is counted */
  const WATER = -0.42;

  it('says which box its land stays within: nothing above water lies outside it', () => {
    const { min, max } = island.shore;
    const [lo, hi] = [island.min, island.max];
    let dry = 0;
    for (let x = lo[0]; x <= hi[0]; x += 2) {
      for (let z = lo[1]; z <= hi[1]; z += 2) {
        if (island.height(x, z) <= WATER) continue; // under the sea
        dry++;
        expect(x >= min[0] - 2 && x <= max[0] + 2 && z >= min[1] - 2 && z <= max[1] + 2, `land at ${x}, ${z}`).toBe(true);
      }
    }
    expect(dry).toBeGreaterThan(500);
  });

  it('says where the town is: a box round the blocks, all of it land', () => {
    const { min, max } = island.town;
    expect(min[0]).toBeLessThan(-3 * pitch - pitch / 2);
    expect(max[1]).toBeGreaterThan(3 * pitch + pitch / 2);
    for (const [x, z] of [[min[0], min[1]], [min[0], max[1]], [max[0], min[1]], [max[0], max[1]], [0, max[1]], [max[0], 0]]) {
      expect(island.height(x, z), `at ${x}, ${z}`).toBeGreaterThan(WATER);
    }
  });

  it('still makes an island when nothing has been claimed', () => {
    const empty = shapeIsland([], pitch);
    expect(empty.height(0, 0)).toBe(0);
    expect(empty.height(empty.max[0], empty.max[1])).toBeLessThan(-2);
  });
});
