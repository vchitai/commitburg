import type { Rules } from './rules.default.ts';

/**
 * Public space earned by density, the way planning standards work: a share of the land is
 * kept for public use, and what gets built on it depends on how many people live nearby.
 *
 * The land is already there. Every superblock keeps its last corner lot for root-level
 * files (see isCivic in layout), and most repositories have far fewer of those than blocks,
 * so the corner usually stands empty. Once a neighbourhood has filled up, it gets a small
 * public space on one of its free corners, unless enough of it is park already (docs are
 * parks). A neighbourhood is a 2x2 cell of blocks, the same unit blocks are joined in, so
 * no full block is more than one block from the nearest public space.
 *
 * Nothing moves and no lot is taken from a file: when a root-level file later claims the
 * corner, the public space goes elsewhere in the cell or disappears.
 */

/** a few benches under trees, or a square with a fountain for a neighbourhood with many buildings */
export type Amenity = 'pocket' | 'square';

export interface BlockUse {
  bx: number;
  bz: number;
  /** buildings standing on the ordinary lots of the block: annexes and the public corner not counted */
  files: number;
  /** how many of those are parks, that is docs */
  parks: number;
  /** a root-level file already stands on the public corner */
  civicTaken: boolean;
  /** lots of this block set aside for a public square, if any */
  reserved?: number;
}

/** Lots of a block that files can build on. */
export function blockCapacity(rules: Rules, bx: number, bz: number): number {
  const all = rules.blockLots * rules.blockLots;
  return all - (rules.civicLots ? 1 : 0) - (rules.townSquare && bx === 0 && bz === 0 ? 4 : 0);
}

/**
 * Where public spaces stand, given the blocks built so far. One per neighbourhood at most.
 * Stateless on purpose: the same city always gets the same public spaces, whether it was
 * played up to this commit or jumped to.
 */
export function planAmenities(rules: Rules, blocks: Iterable<BlockUse>): { bx: number; bz: number; kind: Amenity }[] {
  if (!rules.civicLots || rules.publicSpaceShare <= 0) return [];
  const cells = new Map<string, BlockUse[]>();
  for (const b of blocks) {
    const key = `${Math.floor(b.bx / 2)},${Math.floor(b.bz / 2)}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = []));
    cell.push(b);
  }

  const out: { bx: number; bz: number; kind: Amenity }[] = [];
  for (const cell of cells.values()) {
    const files = cell.reduce((n, b) => n + b.files, 0);
    const capacity = cell.reduce((n, b) => n + blockCapacity(rules, b.bx, b.bz) - (b.reserved ?? 0), 0);
    if (capacity === 0 || files / capacity < rules.publicSpaceShare) continue;
    // already green enough: a district of docs does not need a pocket park
    if (cell.reduce((n, b) => n + b.parks, 0) / capacity >= rules.openSpaceShare) continue;
    // The corner of the low block touches the middle of the cell, so that one is preferred;
    // sorting also makes the choice independent of the order the blocks arrive in.
    const home = [...cell].sort((p, q) => p.bz - q.bz || p.bx - q.bx).find((b) => !b.civicTaken);
    if (!home) continue;
    out.push({ bx: home.bx, bz: home.bz, kind: files >= rules.squareBuildings ? 'square' : 'pocket' });
  }
  return out.sort((p, q) => p.bz - q.bz || p.bx - q.bx);
}
