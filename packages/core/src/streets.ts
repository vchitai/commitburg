/**
 * Streets between superblocks. Layout hands out square blocks and never moves them; this
 * decides which neighbours are drawn as one bigger block, where a road runs, and how a car
 * gets from one block to another. Pure data, like the rest of core: same blocks in, same
 * streets out.
 *
 * Corner (i, j) is the low-x, low-z corner of block (i, j). A horizontal segment runs from
 * corner (i, j) to (i + 1, j), a vertical one from (i, j) to (i, j + 1).
 */

/** What lies between two corners: nothing, a road, or the walk left where two blocks were joined. */
export type Segment = 'none' | 'road' | 'walk';
export type Dir = 'h' | 'v';

/** [toward +x, toward -x, toward +z, toward -z] */
export type Arms = [boolean, boolean, boolean, boolean];

/**
 * Where a lot meets the street: one stretch of road along a side of its block.
 * `out` points from the block toward that road.
 */
export interface Kerb { dir: Dir; i: number; j: number; out: readonly [number, number] }

const key = (x: number, z: number): string => `${x},${z}`;

/** Integer hash of a grid cell. Decides the shape of a neighbourhood from its position alone. */
function mix(x: number, z: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * Which neighbouring blocks are joined. The grid is cut into 2x2 cells and each cell takes
 * one of four shapes: four squares, two wide blocks, two deep blocks, or one big block.
 * Blocks are only ever joined inside one district.
 *
 * Returns keys "h:bx,bz" (block joined with its +x neighbour) and "v:bx,bz" (with its +z
 * neighbour). Pairs and quads only, so a joined block can never wall off a road.
 */
export function mergePlan(blocks: Iterable<readonly [bx: number, bz: number, district: number]>): Set<string> {
  const owner = new Map<string, number>();
  const cells = new Set<string>();
  for (const [bx, bz, d] of blocks) {
    owner.set(key(bx, bz), d);
    cells.add(key(Math.floor(bx / 2), Math.floor(bz / 2)));
  }
  const same = (ax: number, az: number, bx: number, bz: number): boolean => {
    const a = owner.get(key(ax, az));
    return a !== undefined && a === owner.get(key(bx, bz));
  };

  const merged = new Set<string>();
  for (const cell of cells) {
    const [gx, gz] = cell.split(',').map(Number);
    const x = gx * 2;
    const z = gz * 2;
    const wide = (): void => {
      if (same(x, z, x + 1, z)) merged.add(`h:${key(x, z)}`);
      if (same(x, z + 1, x + 1, z + 1)) merged.add(`h:${key(x, z + 1)}`);
    };
    const deep = (): void => {
      if (same(x, z, x, z + 1)) merged.add(`v:${key(x, z)}`);
      if (same(x + 1, z, x + 1, z + 1)) merged.add(`v:${key(x + 1, z)}`);
    };
    const h = mix(gx, gz);
    const shape = h % 6;
    if (shape < 2) continue; // a third of the cells keep their four squares
    if (shape === 2) wide();
    else if (shape === 3) deep();
    else if (shape === 4 && same(x, z, x + 1, z) && same(x, z, x, z + 1) && same(x, z, x + 1, z + 1)) {
      wide();
      deep();
    } else if ((h >>> 8) & 1) wide();
    else deep();
  }
  return merged;
}

/** The street grid around the blocks built so far. */
export class Streets {
  private readonly built = new Set<string>();

  constructor(private readonly merged: ReadonlySet<string> = new Set()) {}

  clear(): void {
    this.built.clear();
  }

  /** Mark a block as built. False when it already was. */
  add(bx: number, bz: number): boolean {
    const k = key(bx, bz);
    if (this.built.has(k)) return false;
    this.built.add(k);
    return true;
  }

  has(bx: number, bz: number): boolean {
    return this.built.has(key(bx, bz));
  }

  /** A road runs wherever a built block has an edge, except between two built blocks that are joined. */
  segment(dir: Dir, i: number, j: number): Segment {
    // the two blocks the segment runs between
    const [ax, az] = dir === 'h' ? [i, j - 1] : [i - 1, j];
    const a = this.has(ax, az);
    const b = this.has(i, j);
    if (!a && !b) return 'none';
    if (a && b && this.merged.has(`${dir === 'h' ? 'v' : 'h'}:${key(ax, az)}`)) return 'walk';
    return 'road';
  }

  private around(i: number, j: number): [Segment, Segment, Segment, Segment] {
    return [this.segment('h', i, j), this.segment('h', i - 1, j), this.segment('v', i, j), this.segment('v', i, j - 1)];
  }

  /** Roads leaving corner (i, j). */
  arms(i: number, j: number): Arms {
    return this.around(i, j).map((s) => s === 'road') as Arms;
  }

  /** A corner no road reaches but a walk does: the middle of four joined blocks. */
  isPlaza(i: number, j: number): boolean {
    const around = this.around(i, j);
    return !around.includes('road') && around.includes('walk');
  }

  /**
   * Corners to drive through from one block to another, following roads only.
   * Null when the two are not connected by road.
   */
  route(from: readonly [number, number], to: readonly [number, number]): [number, number][] | null {
    const cornersOf = ([bx, bz]: readonly [number, number]): [number, number][] =>
      ([[bx + 1, bz + 1], [bx, bz], [bx + 1, bz], [bx, bz + 1]] as [number, number][])
        .filter(([i, j]) => this.arms(i, j).some(Boolean));
    return this.path(cornersOf(from).slice(0, 1), cornersOf(to));
  }

  /**
   * The road a car from this lot pulls out onto: the nearest side of its block with a road
   * along it. `x` and `z` are the lot's place in the block, `lots` the lots along one side.
   * Null when the block has no road on any side.
   */
  kerb(bx: number, bz: number, x: number, z: number, lots: number): Kerb | null {
    const sides: [distance: number, kerb: Kerb][] = [
      [z, { dir: 'h', i: bx, j: bz, out: [0, -1] }],
      [lots - 1 - z, { dir: 'h', i: bx, j: bz + 1, out: [0, 1] }],
      [x, { dir: 'v', i: bx, j: bz, out: [-1, 0] }],
      [lots - 1 - x, { dir: 'v', i: bx + 1, j: bz, out: [1, 0] }],
    ];
    let best: [number, Kerb] | null = null;
    for (const side of sides) {
      if (this.segment(side[1].dir, side[1].i, side[1].j) !== 'road') continue;
      if (!best || side[0] < best[0]) best = side;
    }
    return best && best[1];
  }

  /**
   * Corners to drive through from one stretch of road to another. Empty when both are the
   * same stretch, null when no road joins them.
   */
  between(a: Kerb, b: Kerb): [number, number][] | null {
    if (a.dir === b.dir && a.i === b.i && a.j === b.j) return [];
    const ends = (k: Kerb): [number, number][] => [[k.i, k.j], k.dir === 'h' ? [k.i + 1, k.j] : [k.i, k.j + 1]];
    return this.path(ends(a), ends(b));
  }

  /** Shortest way along roads from any of `starts` to any of `goals`, counted in corners. */
  private path(starts: [number, number][], goals: [number, number][]): [number, number][] | null {
    const wanted = new Set(goals.map(([i, j]) => key(i, j)));
    if (starts.length === 0 || wanted.size === 0) return null;

    const cameFrom = new Map<string, string | null>();
    const queue: [number, number][] = [];
    for (const start of starts) {
      if (cameFrom.has(key(...start))) continue;
      cameFrom.set(key(...start), null);
      queue.push(start);
    }
    for (let head = 0; head < queue.length; head++) {
      const [i, j] = queue[head];
      if (wanted.has(key(i, j))) {
        const path: [number, number][] = [];
        for (let k: string | null = key(i, j); k !== null; k = cameFrom.get(k)!) {
          path.push(k.split(',').map(Number) as [number, number]);
        }
        return path.reverse();
      }
      const [px, nx, pz, nz] = this.arms(i, j);
      const next: [boolean, number, number][] = [[px, i + 1, j], [nx, i - 1, j], [pz, i, j + 1], [nz, i, j - 1]];
      for (const [open, ni, nj] of next) {
        if (!open || cameFrom.has(key(ni, nj))) continue;
        cameFrom.set(key(ni, nj), key(i, j));
        queue.push([ni, nj]);
      }
    }
    return null;
  }
}
