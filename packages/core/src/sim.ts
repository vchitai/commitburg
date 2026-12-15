import type { Building, Change, CityJson, Group, Lot, Op, Status } from './types.ts';
import { classify, testedSourceCandidates } from './classify.ts';
import { isTownHall } from './flavor.ts';
import { NameIndex, folderWords, nameWords } from './host.ts';
import { floorsFor, tierFor } from './tiers.ts';
import { defaultRules, type Rules } from './rules.default.ts';
import {
  allocCivicLot, allocLot, allocTownHall, attachAnnex, createLayout, lotKey, placeOf, releaseLot, replaceOccupant,
  type LayoutState,
} from './layout.ts';

const DAY = 86_400;

interface SimState {
  cursor: number;
  now: number;
  tagCursor: number;
  demolished: number;
  buildings: Map<number, Building>;
  layout: LayoutState;
  /** binary min-heap of [time, file]: moments at which a building's status may change */
  heap: [number, number][];
}

function heapPush(h: [number, number][], item: [number, number]): void {
  h.push(item);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}

function heapPop(h: [number, number][]): [number, number] {
  const top = h[0];
  const last = h.pop()!;
  if (h.length > 0) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}

/**
 * Replays a city.json one commit at a time and reports what changed as render ops.
 * Knows nothing about graphics. Same input, same ops, every time: no randomness.
 */
/** what one commit did in a district: how many files it changed, and the lots of the first few, each once */
interface Touched { files: number; lots: Lot[] }

export class Sim {
  readonly city: CityJson;
  readonly rules: Rules;
  private s: SimState;
  private snaps: SimState[] = [];
  private pathIndex = new Map<string, number>();
  private generated: Set<number>;
  private tags: [number, string][];
  /** source files by the words in their names, for pairing tests and docs with them */
  private names: NameIndex;

  constructor(city: CityJson, rules: Partial<Rules> = {}) {
    this.city = city;
    this.rules = { ...defaultRules, ...rules };
    city.paths.forEach((p, i) => this.pathIndex.set(p, i));
    this.generated = new Set(city.generated ?? []);
    this.tags = [...city.tags].sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
    this.names = new NameIndex(city.paths, (i) => this.groupOf(i) === 'code');
    this.s = {
      cursor: 0, now: 0, tagCursor: 0, demolished: 0,
      buildings: new Map(), layout: createLayout(), heap: [],
    };
    this.snaps[0] = structuredClone(this.s);
  }

  /** number of commits applied so far */
  get cursor(): number { return this.s.cursor; }
  get length(): number { return this.city.commits.length; }
  /** time of the last applied commit */
  get now(): number { return this.s.now; }
  get demolished(): number { return this.s.demolished; }
  get buildings(): ReadonlyMap<number, Building> { return this.s.buildings; }
  get districts(): readonly { name: string; blocks: [number, number][] }[] { return this.s.layout.districts; }

  /** Apply the next commit and return the resulting ops. Empty once the history is exhausted. */
  step(): Op[] {
    const s = this.s;
    if (s.cursor >= this.city.commits.length) return [];
    const [time, author, , changes] = this.city.commits[s.cursor];
    const ops: Op[] = [];

    this.expire(time, ops);
    while (s.tagCursor < this.tags.length && this.tags[s.tagCursor][0] <= time) {
      ops.push({ t: 'landmark', tag: this.tags[s.tagCursor][1] });
      s.tagCursor++;
    }

    const giant = changes.length > this.rules.giantCommitFiles;
    const touched = new Map<number, Touched>();
    for (const ch of changes) this.apply(ch, time, author, giant, ops, touched);

    const bot = this.city.authors[author]?.includes('[bot]') ?? false;
    // a car says "one commit changed both places": a preview has no commits to say it about
    if (!giant && !bot && !this.city.preview && touched.size >= 2) this.vehicles(author, touched, ops);

    s.cursor++;
    s.now = time;
    if (s.cursor % this.rules.snapshotEvery === 0) {
      const k = s.cursor / this.rules.snapshotEvery;
      if (!this.snaps[k]) this.snaps[k] = structuredClone(s);
    }
    return ops;
  }

  /** Jump so that exactly `commitIndex` commits are applied. Going back restores the nearest snapshot. */
  seek(commitIndex: number): void {
    const target = Math.max(0, Math.min(this.length, Math.floor(commitIndex)));
    if (target < this.s.cursor) {
      const k = Math.floor(target / this.rules.snapshotEvery);
      this.s = structuredClone(this.snaps[k]);
    }
    while (this.s.cursor < target) this.step();
  }

  private computeStatus(b: Building, now: number): Status {
    const r = this.rules;
    if (now - b.last >= r.abandonedDays * DAY) return 'abandoned';
    if (b.touches.length >= r.constructionCommits && now - b.touches[0] <= r.constructionWindowDays * DAY) {
      return 'construction';
    }
    return 'normal';
  }

  /** The group of a path. What the generator flagged as machine-written wins over the name-based guess. */
  private groupOf(p: number): Group | 'ignore' {
    const group = classify(this.city.paths[p], this.rules.overrides);
    return group !== 'ignore' && this.generated.has(p) ? 'generated' : group;
  }

  /** Root-level files that are not code are public buildings, one per superblock. */
  private isCivic(path: string, group: Group): boolean {
    return this.rules.civicLots && !path.includes('/') && group !== 'code' && group !== 'test';
  }

  private schedule(b: Building): void {
    const r = this.rules;
    if (b.touches.length >= r.constructionCommits) {
      heapPush(this.s.heap, [b.touches[0] + r.constructionWindowDays * DAY + 1, b.path]);
    }
    heapPush(this.s.heap, [b.last + r.abandonedDays * DAY, b.path]);
  }

  /** Statuses also change when nothing happens: construction ends, buildings fall into disuse. */
  private expire(now: number, ops: Op[]): void {
    const { heap, buildings } = this.s;
    while (heap.length > 0 && heap[0][0] <= now) {
      const [, file] = heapPop(heap);
      const b = buildings.get(file);
      if (!b) continue;
      this.refreshStatus(b, now, ops);
    }
  }

  private refreshStatus(b: Building, now: number, ops: Op[]): void {
    const st = this.computeStatus(b, now);
    if (st !== b.status) {
      b.status = st;
      ops.push({ t: 'status', file: b.path, status: st });
    }
  }

  private touch(b: Building, time: number, giant: boolean): void {
    b.last = time;
    if (!giant) {
      b.touches.push(time);
      if (b.touches.length > this.rules.constructionCommits) b.touches.shift();
    }
    this.schedule(b);
  }

  private apply(ch: Change, time: number, author: number, giant: boolean, ops: Op[], touched: Map<number, Touched>): void {
    const [p, kind, added, deleted, np] = ch;
    let b: Building | null | undefined;
    if (kind === 'D') {
      this.demolish(p, ops);
      return;
    }
    if (kind === 'R' && np !== undefined) {
      b = this.rename(p, np, added - deleted, time, author, giant, ops);
    } else {
      b = this.s.buildings.get(p);
      if (b) this.grow(b, added - deleted, time, author, giant, ops);
      else b = this.create(p, Math.max(0, added - deleted), time, author, giant, ops);
    }
    if (!b) return;
    // the buildings changed in a district are where its cars leave from or pull up
    const seen = touched.get(b.lot.district);
    if (!seen) touched.set(b.lot.district, { files: 1, lots: [b.lot] });
    else {
      seen.files++;
      const key = lotKey(b.lot);
      if (seen.lots.length < this.rules.maxTripsPerCommit && !seen.lots.some((l) => lotKey(l) === key)) seen.lots.push(b.lot);
    }
  }

  private create(p: number, lines: number, time: number, author: number, giant: boolean, ops: Op[]): Building | null {
    const path = this.city.paths[p];
    const group = this.groupOf(p);
    if (group === 'ignore') return null;

    let lot: Lot | null = null;
    let slot = 0;
    /** the path whose street the file is built on: its own, unless it belongs with a source file elsewhere */
    let street = path;
    if (group === 'test' || (group === 'docs' && !isTownHall(path) && !this.isCivic(path, group))) {
      // 1. on the lot of the file it is about, if that file can be found and has room
      const hosts = this.hosts(path, group);
      for (const host of hosts) {
        slot = attachAnnex(this.s.layout, host.lot, p, group);
        if (slot > 0) {
          lot = host.lot;
          break;
        }
      }
      // 2. failing that, a lot of its own among the source files it shares a word with. Only
      // for files from a tree without source code: a test beside its code is on the right street already.
      if (!lot && this.rules.pairByName && this.isSatellite(path)) {
        const neighbour = hosts.find((b) => b.group === 'code') ?? this.neighbour(path);
        if (neighbour) street = this.city.paths[neighbour.path];
      }
    }
    const annex = slot > 0;
    if (!lot && isTownHall(path)) lot = allocTownHall(this.s.layout, this.rules, p);
    if (!lot && this.isCivic(path, group)) lot = allocCivicLot(this.s.layout, this.rules, p);
    lot ??= allocLot(this.s.layout, this.rules, street, p);

    const tier = tierFor(lines, 1, this.rules);
    const floors = floorsFor(group, tier, lines, this.rules.tierThresholds);
    const b: Building = {
      path: p, group, lot, annex, slot, lines, tier, floors,
      floorAuthors: group === 'code' ? new Array<number>(floors).fill(author) : [],
      status: 'normal', touches: [], last: time,
    };
    this.s.buildings.set(p, b);
    this.touch(b, time, giant);
    ops.push({ t: 'build', file: p, lot, annex, group, tier, floors, by: author });
    return b;
  }

  /**
   * Buildings a test or a doc may be put with, most likely first. A test tries the source
   * next to it in its own directory before anything else; after that, names decide.
   */
  private hosts(path: string, group: 'test' | 'docs'): Building[] {
    const out: Building[] = [];
    const add = (index: number | undefined, sourceOnly: boolean): void => {
      const b = this.s.buildings.get(index ?? -1);
      if (b && !b.annex && (!sourceOnly || b.group === 'code') && !out.includes(b)) out.push(b);
    };
    if (group === 'test') for (const cand of testedSourceCandidates(path)) add(this.pathIndex.get(cand), false);
    if (!this.rules.pairByName) return out.slice(0, 1);
    let found = this.names.match(nameWords(path));
    if (found.length === 0) found = this.names.match(folderWords(path));
    for (const i of found.slice(0, 12)) add(i, true);
    return out;
  }

  /** True when no source file stands in the district the path belongs to: `docs/`, `tests/`. */
  private isSatellite(path: string): boolean {
    const d = this.s.layout.byName[placeOf(path).district];
    if (d === undefined) return true;
    for (const b of this.s.buildings.values()) {
      if (b.group === 'code' && !b.annex && b.lot.district === d) return false;
    }
    return true;
  }

  /** The standing source file nearest in name, by one shared word or more. */
  private neighbour(path: string): Building | undefined {
    let found = this.names.near(nameWords(path));
    if (found.length === 0) found = this.names.near(folderWords(path));
    for (const i of found) {
      const b = this.s.buildings.get(i);
      if (b && !b.annex && b.group === 'code') return b;
    }
    return undefined;
  }

  private grow(b: Building, delta: number, time: number, author: number, giant: boolean, ops: Op[]): void {
    b.lines = Math.max(0, b.lines + delta);
    const tier = tierFor(b.lines, b.tier, this.rules);
    if (tier !== b.tier) {
      b.tier = tier;
      ops.push({ t: 'tier', file: b.path, tier });
    }
    const floors = floorsFor(b.group, tier, b.lines, this.rules.tierThresholds);
    if (floors !== b.floors) {
      if (b.group === 'code') {
        // A floor belongs to the author of the commit that added it; shrinking removes from the top.
        while (b.floorAuthors.length < floors) b.floorAuthors.push(author);
        b.floorAuthors.length = floors;
      }
      b.floors = floors;
      ops.push({ t: 'floors', file: b.path, floors, by: author });
    }
    this.touch(b, time, giant);
    this.refreshStatus(b, time, ops);
  }

  private demolish(p: number, ops: Op[]): void {
    const b = this.s.buildings.get(p);
    if (!b) return;
    releaseLot(this.s.layout, b.lot, p);
    this.s.buildings.delete(p);
    this.s.demolished++;
    ops.push({ t: 'demolish', file: p });
  }

  private rename(from: number, to: number, delta: number, time: number, author: number, giant: boolean, ops: Op[]): Building | null {
    const old = this.s.buildings.get(from);
    if (!old) return this.create(to, Math.max(0, delta), time, author, giant, ops);

    const newPath = this.city.paths[to];
    const group = this.groupOf(to);
    if (group === 'ignore') {
      this.demolish(from, ops);
      return null;
    }

    const a = placeOf(this.city.paths[from]);
    const c = placeOf(newPath);
    if (group === old.group && a.district === c.district && a.run === c.run && this.isCivic(newPath, group) === this.isCivic(this.city.paths[from], old.group) && isTownHall(newPath) === isTownHall(this.city.paths[from])) {
      // Same street, same kind of building: it keeps its lot and only changes its name.
      this.s.buildings.delete(from);
      old.path = to;
      this.s.buildings.set(to, old);
      replaceOccupant(this.s.layout, old.lot, from, to);
      ops.push({ t: 'rename', file: from, to });
      this.grow(old, delta, time, author, giant, ops);
      return old;
    }

    // Moved elsewhere: demolish, rebuild on a new lot, and let a moving truck drive between the two.
    const fromLot = old.lot;
    const lines = Math.max(0, old.lines + delta);
    const { floorAuthors, touches } = old;
    this.demolish(from, ops);
    this.s.demolished--; // a move is not a loss
    const b = this.create(to, lines, time, author, giant, ops);
    if (!b) return null;
    if (b.group === 'code' && floorAuthors.length > 0) {
      b.floorAuthors = b.floorAuthors.map((own, i) => floorAuthors[i] ?? own);
    }
    b.touches = giant ? touches : [...touches, time].slice(-this.rules.constructionCommits);
    this.schedule(b);
    this.refreshStatus(b, time, ops);
    ops.push({ t: 'move', file: to, from: fromLot, to: b.lot, by: author });
    return b;
  }

  /**
   * Cars run between districts changed by the same commit. Busiest pairs first.
   * Each drives from a building the commit changed to another it changed, and when the
   * commit changed several in a district its cars use different ones.
   */
  private vehicles(author: number, touched: Map<number, Touched>, ops: Op[]): void {
    const ds = [...touched.entries()].sort((x, y) => y[1].files - x[1].files || x[0] - y[0]);
    const pairs: [number, number, number][] = [];
    for (let i = 0; i < ds.length; i++) {
      for (let j = i + 1; j < ds.length; j++) pairs.push([ds[i][0], ds[j][0], ds[i][1].files + ds[j][1].files]);
    }
    pairs.sort((x, y) => y[2] - x[2] || x[0] - y[0] || x[1] - y[1]);
    pairs.slice(0, this.rules.maxTripsPerCommit).forEach(([from, to], trip) => {
      const a = touched.get(from)!.lots;
      const b = touched.get(to)!.lots;
      ops.push({ t: 'vehicle', author, from, to, fromLot: a[trip % a.length], toLot: b[trip % b.length] });
    });
  }
}
