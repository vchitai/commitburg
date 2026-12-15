import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { InstancePool } from '../src/pool.ts';
import { StreetLayer, keepRight } from '../src/streets.ts';

const PITCH = 7;
const LOTS = 4;
const SIZE = 1.5;

function streets(blocks: [number, number][], merged: string[] = []): StreetLayer {
  const pool = { add: () => 0, release: () => {} } as unknown as InstancePool;
  const layer = new StreetLayer(() => pool, pool, PITCH, LOTS * SIZE, new Set(merged), () => new THREE.Color());
  for (const [bx, bz] of blocks) layer.build(bx, bz);
  return layer;
}
const lot = (bx: number, bz: number, x: number, z: number) => ({ bx, bz, x, z });
const lotCentre = (l: ReturnType<typeof lot>): [number, number] => [l.bx * PITCH + (l.x - 1.5) * SIZE, l.bz * PITCH + (l.z - 1.5) * SIZE];
const axisAligned = (route: [number, number][]): boolean =>
  route.every((pt, n) => n === 0 || Math.abs(pt[0] - route[n - 1][0]) < 1e-9 !== Math.abs(pt[1] - route[n - 1][1]) < 1e-9);

describe('a car between two buildings', () => {
  it('leaves from the kerb beside the first and stops at the kerb beside the second', () => {
    const s = streets([[0, 0], [1, 0], [2, 0], [2, 1]]);
    const from = lot(0, 0, 1, 0);
    const to = lot(2, 1, 2, 3);
    const route = s.drive(from, to, LOTS, SIZE)!;

    // the two ends are on the edge of each lot's own block, level with the lot
    expect(route[0]).toEqual([lotCentre(from)[0], -3]);
    expect(route[route.length - 1]).toEqual([lotCentre(to)[0], PITCH + 3]);
    // half a road out from the kerb, then along roads only
    expect(route[1]).toEqual([lotCentre(from)[0], -3.5]);
    expect(axisAligned(route)).toBe(true);
    // every point between the kerbs lies in the middle of a road, never inside a block
    for (const [x, z] of route.slice(1, -1)) {
      const onRoad = (v: number): boolean => Math.abs((((v + 3.5) % PITCH) + PITCH) % PITCH) < 1e-9;
      expect(onRoad(x) || onRoad(z), `${x},${z}`).toBe(true);
    }
  });

  it('starts somewhere else for every building, not at one point for the whole district', () => {
    const s = streets([[0, 0], [1, 0]]);
    const to = lot(1, 0, 3, 3);
    const starts = [lot(0, 0, 0, 0), lot(0, 0, 2, 0), lot(0, 0, 0, 2), lot(0, 0, 1, 3)].map((l) => s.drive(l, to, LOTS, SIZE)![0]);
    expect(new Set(starts.map(String)).size).toBe(4);
  });

  it('crosses straight over when the two face each other across one road', () => {
    const s = streets([[0, 0], [1, 0]]);
    expect(s.drive(lot(0, 0, 3, 1), lot(1, 0, 0, 1), LOTS, SIZE)).toEqual([[3, -0.75], [3.5, -0.75], [4, -0.75]]);
    // two doors down on the same side: out, along, back in
    expect(s.drive(lot(0, 0, 0, 0), lot(0, 0, 2, 0), LOTS, SIZE)).toEqual([[-2.25, -3], [-2.25, -3.5], [0.75, -3.5], [0.75, -3]]);
  });

  it('does not run where there is no road', () => {
    const s = streets([[0, 0], [5, 5]]);
    expect(s.drive(lot(0, 0, 0, 0), lot(5, 5, 0, 0), LOTS, SIZE)).toBeNull();
    expect(s.drive(lot(0, 0, 0, 0), lot(9, 9, 0, 0), LOTS, SIZE)).toBeNull();
    // one building to itself is no trip
    expect(s.drive(lot(0, 0, 1, 0), lot(0, 0, 1, 0), LOTS, SIZE)!.length).toBeLessThan(2);
  });

  it('uses another side of the block where the road gave way to a walk', () => {
    const s = streets([[0, 0], [1, 0], [2, 0]], ['h:0,0']);
    const route = s.drive(lot(0, 0, 3, 1), lot(2, 0, 0, 0), LOTS, SIZE)!;
    expect(route[0]).toEqual([2.25, -3]); // out by the north side, not onto the walk to the east
    expect(axisAligned(route)).toBe(true);
  });
});

describe('keepRight', () => {
  it('shifts each stretch of road to its right and joins them at the corners', () => {
    // off the kerb northward, east along the road, south down the next, and in to the kerb on the east
    const line: [number, number][] = [[0, 0], [0, -1], [5, -1], [5, 4], [6, 4]];
    const route = keepRight(line, 0.2);
    expect(route[0]).toEqual([0, 0]);                     // the kerb stays put
    expect(route[route.length - 1]).toEqual([6, 4]);
    expect(route[1][0]).toBe(0);                          // pulling out stays a straight line
    expect(route[1][1]).toBeCloseTo(-0.8);                // heading +x, the right-hand lane is toward +z
    expect(route[2][0]).toBeCloseTo(4.8);                 // heading +z, it is toward -x
    expect(route[2][1]).toBeCloseTo(-0.8);
    expect(route[3]).toEqual([4.8, 4]);
    expect(axisAligned(route)).toBe(true);
  });

  it('leaves a straight crossing alone', () => {
    const line: [number, number][] = [[3, 0], [3.5, 0], [4, 0]];
    expect(keepRight(line, 0.2)).toEqual(line);
  });
});
