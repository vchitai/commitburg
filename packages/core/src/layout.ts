import type { Lot } from './types.ts';
import type { Rules } from './rules.default.ts';

/**
 * Land allocation. The one rule everything else depends on: a lot that has been
 * handed out never moves. The city only ever appends, so old buildings stay put
 * while it grows.
 *
 * The state is plain data so that it can be snapshotted with structuredClone.
 */
export interface DistrictState {
  /** top-level directory, '' for files in the repo root */
  name: string;
  /** superblocks owned, in the order they were claimed */
  blocks: [bx: number, bz: number][];
  /** second-level directory -> run segments it owns, in claim order */
  runs: Record<string, number[]>;
  /** number of run segments claimed so far in this district */
  nextSeg: number;
  /**
   * run -> how many of its segments, from the first, are known to be full. Only a shortcut:
   * the search for a free lot starts there instead of at the first segment, which in a
   * directory of ten thousand files is the difference between seconds and milliseconds.
   * Forgotten whenever a lot in the district is given back. Optional: older snapshots lack it.
   */
  full?: Record<string, number>;
}

export interface LayoutState {
  districts: DistrictState[];
  byName: Record<string, number>;
  /** "bx,bz" -> district index */
  usedBlocks: Record<string, number>;
  /** lot key -> the files on it by slot, -1 where a slot is empty. See SLOTS. */
  lots: Record<string, number[]>;
  maxRing: number;
}

// Square spiral out from (0, 0). Module-level cache; the sequence is fixed, so sharing it is safe.
const spiralCache: [number, number][] = [[0, 0]];
let sx = 0, sz = 0, sdx = 1, sdz = 0, sSeg = 1, sPassed = 0, sTurns = 0;
export function spiral(i: number): [number, number] {
  while (spiralCache.length <= i) {
    sx += sdx;
    sz += sdz;
    sPassed++;
    spiralCache.push([sx, sz]);
    if (sPassed === sSeg) {
      sPassed = 0;
      [sdx, sdz] = [-sdz, sdx];
      sTurns++;
      if (sTurns % 2 === 0) sSeg++;
    }
  }
  return spiralCache[i];
}

export const lotKey = (l: Lot): string => `${l.bx},${l.bz},${l.x},${l.z}`;

/**
 * What fits on one lot: the building in slot 0, up to three sheds for its tests in slots
 * 1 to 3 and up to two gardens for docs about it in slots 4 and 5.
 */
export const SLOTS = { test: [1, 2, 3], docs: [4, 5] } as const;
const SLOT_COUNT = 6;
const emptyLot = (main: number): number[] => {
  const slots = new Array<number>(SLOT_COUNT).fill(-1);
  slots[0] = main;
  return slots;
};

export function createLayout(): LayoutState {
  const state: LayoutState = { districts: [], byName: {}, usedBlocks: {}, lots: {}, maxRing: 0 };
  ensureDistrict(state, ''); // root files always own the centre block
  return state;
}

/** Split a path into its district (top-level dir) and run (second-level dir). */
export function placeOf(path: string): { district: string; run: string } {
  const segs = path.split('/');
  if (segs.length === 1) return { district: '', run: '' };
  return { district: segs[0], run: segs.length >= 3 ? segs[1] : '' };
}

function claimBlock(state: LayoutState, d: number, bx: number, bz: number): void {
  state.usedBlocks[`${bx},${bz}`] = d;
  state.districts[d].blocks.push([bx, bz]);
  state.maxRing = Math.max(state.maxRing, Math.abs(bx), Math.abs(bz));
}

/** A new district takes the free superblock closest to the centre, in spiral order. */
export function ensureDistrict(state: LayoutState, name: string): number {
  const existing = state.byName[name];
  if (existing !== undefined) return existing;
  const d = state.districts.length;
  state.districts.push({ name, blocks: [], runs: {}, nextSeg: 0 });
  state.byName[name] = d;
  for (let i = 0; ; i++) {
    const [bx, bz] = spiral(i);
    if (state.usedBlocks[`${bx},${bz}`] === undefined) {
      claimBlock(state, d, bx, bz);
      break;
    }
  }
  return d;
}

/** A full district takes the free superblock closest to its own centroid. Ties go to spiral order. */
function growDistrict(state: LayoutState, d: number): void {
  const blocks = state.districts[d].blocks;
  const cx = blocks.reduce((s, b) => s + b[0], 0) / blocks.length;
  const cz = blocks.reduce((s, b) => s + b[1], 0) / blocks.length;
  const side = 2 * (state.maxRing + 1) + 1;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < side * side; i++) {
    const [bx, bz] = spiral(i);
    if (state.usedBlocks[`${bx},${bz}`] !== undefined) continue;
    const dist = (bx - cx) ** 2 + (bz - cz) ** 2;
    if (dist < bestDist - 1e-9) {
      bestDist = dist;
      best = i;
    }
  }
  const [bx, bz] = spiral(best);
  claimBlock(state, d, bx, bz);
}

function segmentLot(state: LayoutState, rules: Rules, d: number, seg: number, k: number): Lot {
  const perRow = rules.blockLots / rules.segmentLots;
  const perBlock = perRow * rules.blockLots;
  const [bx, bz] = state.districts[d].blocks[Math.floor(seg / perBlock)];
  const inBlock = seg % perBlock;
  return { district: d, bx, bz, x: (inBlock % perRow) * rules.segmentLots + k, z: Math.floor(inBlock / perRow) };
}

/**
 * Give `file` a lot of its own. Order of preference:
 * 1. the first free lot in the run of its directory (lots vacated by deleted files come first),
 * 2. a new segment for that run, in the next free spot of the district,
 * 3. a new superblock for the district.
 */
export function allocLot(state: LayoutState, rules: Rules, path: string, file: number): Lot {
  // `path` decides the street. Usually the file's own; for a doc or a test from a tree of
  // its own, the path of the source file it belongs with.
  const place = placeOf(path);
  const d = ensureDistrict(state, place.district);
  const district = state.districts[d];
  const run = (district.runs[place.run] ??= []);
  const perBlock = (rules.blockLots / rules.segmentLots) * rules.blockLots;

  const take = (seg: number): Lot | null => {
    for (let k = 0; k < rules.segmentLots; k++) {
      const lot = segmentLot(state, rules, d, seg, k);
      if (isCivic(rules, lot) || isSquare(rules, lot)) continue; // kept for public use
      if (publicSquare(rules, Math.floor(seg / perBlock)) > 0 && isMiddle(rules, lot)) continue;
      const key = lotKey(lot);
      if (!state.lots[key]) {
        state.lots[key] = emptyLot(file);
        return lot;
      }
    }
    return null;
  };

  const full = (district.full ??= {});
  for (let i = full[place.run] ?? 0; i < run.length; i++) {
    const lot = take(run[i]);
    if (lot) {
      full[place.run] = i; // everything before it was full; this one may still have room
      return lot;
    }
  }
  full[place.run] = run.length;
  // A new segment may consist of reserved lots only (the town square): then claim the next one too.
  for (;;) {
    const seg = district.nextSeg++;
    if (Math.floor(seg / perBlock) >= district.blocks.length) growDistrict(state, d);
    run.push(seg);
    const lot = take(seg);
    if (lot) return lot;
  }
}

/** the middle 2x2 lots of a block */
function isMiddle(rules: Rules, lot: Pick<Lot, 'x' | 'z'>): boolean {
  const lo = rules.blockLots / 2 - 1;
  return lot.x >= lo && lot.x <= lo + 1 && lot.z >= lo && lot.z <= lo + 1;
}

/** The town square: the middle 2x2 lots of the centre block. Nothing but the town hall stands there. */
export function isSquare(rules: Rules, lot: Pick<Lot, 'bx' | 'bz' | 'x' | 'z'>): boolean {
  return rules.townSquare && lot.bx === 0 && lot.bz === 0 && isMiddle(rules, lot);
}

/**
 * Which public square a block holds, counted within its district: 1 for the first, 2 for the
 * second, 0 for none. `blockIndex` is the block's place in the order the district claimed
 * its blocks. The middle four lots of such a block are never handed to a file.
 *
 * Square k sits in block floor(k * publicFiles / lots per block). A district with that many
 * buildings on lots of their own has always claimed that block already, so the land is
 * there by the time the building is earned.
 */
export function publicSquare(rules: Rules, blockIndex: number): number {
  if (rules.publicFiles <= 0) return 0;
  const lots = rules.blockLots * rules.blockLots;
  const k = Math.ceil((blockIndex * lots) / rules.publicFiles);
  return k > 0 && Math.floor((k * rules.publicFiles) / lots) === blockIndex ? k : 0;
}

/** The lot that anchors the town hall: the first of the four square lots. Null when it is taken. */
export function allocTownHall(state: LayoutState, rules: Rules, file: number): Lot | null {
  if (!rules.townSquare) return null;
  const lo = rules.blockLots / 2 - 1;
  const lot: Lot = { district: 0, bx: 0, bz: 0, x: lo, z: lo };
  const key = lotKey(lot);
  if (state.lots[key]) return null;
  state.lots[key] = emptyLot(file);
  return lot;
}

/** The civic lot of a superblock is its last corner. Districts never build on it. */
export function isCivic(rules: Rules, lot: Pick<Lot, 'x' | 'z'>): boolean {
  return rules.civicLots && lot.x === rules.blockLots - 1 && lot.z === rules.blockLots - 1;
}

/**
 * Give a root-level public file (README, config, Dockerfile...) the civic lot of the superblock
 * closest to the centre that still has one free. One per block, so parks, water towers and
 * depots end up spread through every neighbourhood instead of crowding the middle.
 */
export function allocCivicLot(state: LayoutState, rules: Rules, file: number): Lot {
  const corner = rules.blockLots - 1;
  for (let i = 0; ; i++) {
    const [bx, bz] = spiral(i);
    const lot: Lot = { district: 0, bx, bz, x: corner, z: corner };
    const key = lotKey(lot);
    if (!state.lots[key]) {
      state.lots[key] = emptyLot(file);
      return lot;
    }
  }
}

/**
 * Try to put a test or a doc on the lot of the file it is about.
 * Returns the slot it got, or 0 when the lot has no room left for that kind.
 */
export function attachAnnex(state: LayoutState, lot: Lot, file: number, kind: keyof typeof SLOTS): number {
  const slots = state.lots[lotKey(lot)];
  if (!slots) return 0;
  for (const i of SLOTS[kind]) {
    if (slots[i] === -1) {
      slots[i] = file;
      return i;
    }
  }
  return 0;
}

export function replaceOccupant(state: LayoutState, lot: Lot, from: number, to: number): void {
  const slots = state.lots[lotKey(lot)];
  if (!slots) return;
  const i = slots.indexOf(from);
  if (i >= 0) slots[i] = to;
}

/** Vacate a file's place. The lot becomes reusable once neither the main building nor an annex is left. */
export function releaseLot(state: LayoutState, lot: Lot, file: number): void {
  const key = lotKey(lot);
  const slots = state.lots[key];
  if (!slots) return;
  const i = slots.indexOf(file);
  if (i >= 0) slots[i] = -1;
  if (slots.every((f) => f === -1)) {
    delete state.lots[key];
    // a lot came free somewhere in the district: the next search starts from the first segment again
    const district = state.districts[lot.district];
    if (district) district.full = {};
  }
}
