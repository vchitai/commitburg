import * as THREE from 'three';
import { Streets, type Arms, type Dir } from '@commitburg/core';
import type { InstancePool } from './pool.ts';

type Placed = [pool: InstancePool, id: number];
type Put = (key: string, x: number, y: number, z: number, rot?: number, s?: number) => void;
type Slab = (x: number, z: number, sx: number, sz: number, color?: THREE.Color) => void;

const QUARTER = Math.PI / 2;
const PAVING = '#e6dfcf';
/** top of a block pad, a paved walk or a pavement */
const PAD_TOP = 0.02;

/** Corner tiles of City Kit (Roads) and the sides the unrotated model opens to: +x, -x, +z, -z. */
const TILES: [key: string, arms: Arms][] = [
  ['road-crossroad', [true, true, true, true]],
  ['road-intersection', [true, true, true, false]],
  ['road-straight', [true, true, false, false]],
  ['road-bend', [false, true, true, false]],
  ['road-end', [true, false, false, false]],
];
/** A quarter turn about Y carries +x to -z, -z to -x, -x to +z and +z to +x. */
const turn = ([px, nx, pz, nz]: Arms): Arms => [pz, nz, nx, px];

/** The tile and rotation whose openings match the roads leaving a corner. */
export function tileFor(arms: Arms): [key: string, rot: number] | null {
  for (const [key, base] of TILES) {
    let a = base;
    for (let k = 0; k < 4; k++) {
      if (a.every((open, n) => open === arms[n])) return [key, k * QUARTER];
      a = turn(a);
    }
  }
  return null;
}

/**
 * Move a route off the middle of the road into the right-hand lane. Every stretch is shifted
 * sideways and the shifted stretches are joined up, so a car turns a corner without jumping.
 * The first and the last stretch are the car pulling off and onto the kerb, across the road
 * rather than along it, and are not shifted. Stretches must run along x or along z.
 */
export function keepRight(line: readonly (readonly [number, number])[], lane: number): [number, number][] {
  const last = line.length - 1;
  const shift = (n: number): [number, number] => {
    if (n <= 1 || n >= last) return [0, 0];
    const dx = Math.sign(line[n][0] - line[n - 1][0]);
    const dz = Math.sign(line[n][1] - line[n - 1][1]);
    return [-dz * lane, dx * lane];
  };
  return line.map(([x, z], n): [number, number] => {
    const before = shift(n);
    const after = shift(n + 1);
    const straight = before[0] === after[0] && before[1] === after[1];
    return straight ? [x + before[0], z + before[1]] : [x + before[0] + after[0], z + before[1] + after[1]];
  });
}

/**
 * Draws the streets: road tiles, the walks where blocks were joined, lamps and crossing lights.
 * Which stretch is road and which is walk comes from core; this only places the models.
 * Nothing here belongs to a file, so none of it can be picked.
 */
export class StreetLayer {
  private readonly plan: Streets;
  private readonly drawn = new Map<string, { state: string; pieces: Placed[] }>();
  private readonly color = new THREE.Color();

  constructor(
    private readonly pool: (key: string) => InstancePool,
    private readonly ground: InstancePool,
    private readonly pitch: number,
    private readonly side: number,
    merged: ReadonlySet<string>,
    /** lawn colour of a block, so the strip between two joined blocks can match them */
    private readonly lawn: (bx: number, bz: number) => THREE.Color,
  ) {
    this.plan = new Streets(merged);
  }

  /** Forget what was drawn. The pools themselves are emptied by the caller. */
  clear(): void {
    this.plan.clear();
    this.drawn.clear();
  }

  /** Lay the streets around a newly built block. The four stretches along its edges and its four corners may change. */
  build(bx: number, bz: number): void {
    if (!this.plan.add(bx, bz)) return;
    this.syncSegment('h', bx, bz);
    this.syncSegment('h', bx, bz + 1);
    this.syncSegment('v', bx, bz);
    this.syncSegment('v', bx + 1, bz);
    for (const [i, j] of [[bx, bz], [bx + 1, bz], [bx, bz + 1], [bx + 1, bz + 1]]) this.syncCorner(i, j);
  }

  /**
   * World points to drive through from one lot to another: off the kerb beside the first,
   * along the roads, up to the kerb beside the second. Null when no road joins them.
   * A lot is given by its block and its place in it; `lots` is the lots along one side of a
   * block and `size` the width of one.
   */
  drive(
    from: { bx: number; bz: number; x: number; z: number },
    to: { bx: number; bz: number; x: number; z: number },
    lots: number,
    size: number,
  ): [number, number][] | null {
    const a = this.plan.kerb(from.bx, from.bz, from.x, from.z, lots);
    const b = this.plan.kerb(to.bx, to.bz, to.x, to.z, lots);
    if (!a || !b) return null;
    const corners = this.plan.between(a, b);
    if (!corners) return null;

    const half = (lots * size) / 2;
    const verge = (this.pitch - lots * size) / 2; // from the edge of a block to the middle of the road
    /** the edge of the block beside the lot, and the middle of the road in front of that */
    const stops = (l: typeof from, [ox, oz]: readonly [number, number]): [[number, number], [number, number]] => {
      const x = ox !== 0 ? l.bx * this.pitch + ox * half : l.bx * this.pitch + (l.x - (lots - 1) / 2) * size;
      const z = oz !== 0 ? l.bz * this.pitch + oz * half : l.bz * this.pitch + (l.z - (lots - 1) / 2) * size;
      return [[x, z], [x + ox * verge, z + oz * verge]];
    };
    const [kerbA, roadA] = stops(from, a.out);
    const [kerbB, roadB] = stops(to, b.out);
    // one building to itself, or two in line behind one kerb: nowhere to drive
    if (kerbA[0] === kerbB[0] && kerbA[1] === kerbB[1]) return [kerbA];
    const points: [number, number][] = [kerbA, roadA];
    for (const [i, j] of corners) points.push([(i - 0.5) * this.pitch, (j - 0.5) * this.pitch]);
    points.push(roadB, kerbB);
    // two lots facing each other across one road share the point in the middle of it
    return points.filter((pt, n) => n === 0 || Math.abs(pt[0] - points[n - 1][0]) + Math.abs(pt[1] - points[n - 1][1]) > 1e-6);
  }

  /** Redraw one stretch or corner only when what belongs there has changed. */
  private sync(key: string, state: string, draw: (put: Put, slab: Slab) => void): void {
    const old = this.drawn.get(key);
    if (old?.state === state) return;
    if (old) for (const [pool, id] of old.pieces) pool.release(id);
    const pieces: Placed[] = [];
    draw(
      (k, x, y, z, rot = 0, s = 1) => {
        const pool = this.pool(k);
        pieces.push([pool, pool.add(-1, x, y, z, rot, s, s, s)]);
      },
      (x, z, sx, sz, color) => {
        pieces.push([this.ground, this.ground.add(-1, x, -PAD_TOP, z, 0, sx, PAD_TOP * 2, sz, color ?? this.color.set(PAVING))]);
      },
    );
    this.drawn.set(key, { state, pieces });
  }

  private syncSegment(dir: Dir, i: number, j: number): void {
    const state = this.plan.segment(dir, i, j);
    this.sync(`${dir}:${i},${j}`, state, (put, slab) => {
      if (state === 'none') return;
      const x0 = (i - 0.5) * this.pitch;
      const z0 = (j - 0.5) * this.pitch;
      // Everything is laid out for a stretch running along +x and turned for one running along +z.
      const rot = dir === 'h' ? 0 : -QUARTER;
      const at = (along: number, across: number): [number, number] =>
        dir === 'h' ? [x0 + along, z0 + across] : [x0 - across, z0 + along];
      const lamp = (along: number, across: number): void => {
        const [x, z] = at(along, across);
        // the arm of the lamp reaches toward -z: turn it to hang over the middle of the street
        put('streetlamp', x, PAD_TOP, z, across > 0 ? rot : rot + Math.PI);
      };

      if (state === 'road') {
        for (let t = 0; t < this.side; t++) {
          const [x, z] = at(1 + t, 0);
          put('road-straight', x, 0, z, rot);
        }
        // one lamp on each pavement, staggered
        lamp(2, 0.45);
        lamp(this.side - 1, -0.45);
        return;
      }

      // A walk: the two lawns run on into each other, with a footpath where the road was,
      // trees along it and a pair of lamps half way.
      for (const [across, width] of [[-0.34, 0.32], [0, 0.36], [0.34, 0.32]]) {
        const [cx, cz] = at(this.pitch / 2, across);
        slab(cx, cz, dir === 'h' ? this.side : width, dir === 'h' ? width : this.side, across === 0 ? undefined : this.lawn(i, j));
      }
      const trees = Math.round(this.side);
      for (let n = 0; n < trees; n++) {
        if (n === trees / 2 - 0.5) continue; // leave the middle to the lamps when the count is odd
        const [x, z] = at(0.5 + (this.side / trees) * (n + 0.5), n % 2 === 0 ? 0.34 : -0.34);
        put(n % 2 === 0 ? 'tree-small' : 'tree-large', x, PAD_TOP, z, n, n % 2 === 0 ? 0.8 : 0.62);
      }
      lamp(this.pitch / 2, 0.2);
      lamp(this.pitch / 2, -0.2);
    });
  }

  private syncCorner(i: number, j: number): void {
    const arms = this.plan.arms(i, j);
    const plaza = this.plan.isPlaza(i, j);
    const tile = tileFor(arms);
    const state = plaza ? 'plaza' : tile ? `${tile[0]}@${tile[1]}` : 'none';
    this.sync(`c:${i},${j}`, state, (put, slab) => {
      const x = (i - 0.5) * this.pitch;
      const z = (j - 0.5) * this.pitch;
      if (plaza) {
        // the middle of four joined blocks: a paved square under one big tree
        slab(x, z, 1, 1);
        put('tree-large', x, PAD_TOP, z, 0, 1.15);
        return;
      }
      if (!tile) return;
      put(tile[0], x, 0, z, tile[1]);
      if (arms.filter(Boolean).length < 3) return;

      // Crossing lights. Each stands on the far right-hand corner for the traffic it faces;
      // the lamps of the model point toward -x. Two per crossing keeps the count down.
      const [px, nx, pz, nz] = arms;
      const c = 0.44;
      const lights: [from: boolean, dx: number, dz: number, rot: number][] = [
        [nx, c, c, 0],             // driving toward +x
        [px, -c, -c, Math.PI],     // toward -x
        [nz, -c, c, -QUARTER],     // toward +z
        [pz, c, -c, QUARTER],      // toward -z
      ];
      let placed = 0;
      for (const [from, dx, dz, rot] of lights) {
        if (!from || placed === 2) continue;
        put('signal', x + dx, 0.02, z + dz, rot);
        placed++;
      }
    });
  }
}
