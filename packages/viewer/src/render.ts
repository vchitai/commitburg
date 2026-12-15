import * as THREE from 'three';
import {
  Sim, authorColor, flavorOf, isSquare, languageOf, lotKey, mergePlan, planAmenities, planPublic,
  type Amenity, type BlockUse, type CityJson, type Flavor, type Group, type Lot, type Op, type PublicKind,
} from '@commitburg/core';
import { PUBLIC_MODELS, publicPieces } from './civic.ts';
import { regionSize } from './quality.ts';
import { LIFE_MODELS, Life } from './life.ts';
import { underClouds } from './sky.ts';
import { Assets, type ModelSpec } from './assets.ts';
import { InstancePool, baseBox } from './pool.ts';
import { SCENERY_MODELS, Scenery } from './scenery.ts';
import { keepRight, StreetLayer } from './streets.ts';

// ---- world units: one Kenney road tile is 1 x 1 ----
export const LOT = 1.5;
const FLOOR_H = 0.36;       // one Modular storey at scale 0.58
const MODULE = 0.58;
const MAX_VEHICLES = 60;
/** street furniture too small to see from far off: not drawn there at all. Never anything that stands for a file. */
const SMALL = /^(streetlamp|lamp|signal|barrier|cone|bench|parasol|pub:lantern)/;
/** too flat or too thin for a shadow worth drawing; cars also, so that traffic does not redraw the shadows of the town */
const NO_SHADOW = /^(road-|streetlamp$|signal$|car:|barrier$|cone$|bench$)/;
/** keep their shape at any distance: a tree as a box is no tree */
const SHAPELY = /^(tree-|fountain|townhall)/;
/** Above this many paths the low tiers fall back to stacked pieces: 60 triangles a house instead of 1,000. */
const LIGHT_MODE_PATHS = 4000;

const SUBURBAN = 'city-kit-suburban';
const MODULAR = 'modular-buildings';
const INDUSTRIAL = 'city-kit-industrial';
const COMMERCIAL = 'city-kit-commercial';
const ROADS = 'city-kit-roads';
const CARS = 'car-kit';

const stacked = (file: string, tint: ModelSpec['tint']): ModelSpec =>
  ({ pack: MODULAR, file, scale: MODULE, texture: 'variation-b.png', tint });
const fixed = (pack: string, file: string): ModelSpec => ({ pack, file, fit: 1.3, recenter: true });

/** Which model stands for what. Changing the art means changing this table, not the code below. */
const HOUSES: string[][] = [
  ['building-type-a', 'building-type-g', 'building-type-i', 'building-type-m'], // tier 1
  ['building-type-k', 'building-type-r'],                                       // tier 2
];
const BASES = ['building-door', 'building-door-window'];
const BODIES = ['building-windows', 'building-window', 'building-window-wide', 'building-windows-sills'];
const FIXED: Record<Exclude<Group, 'code' | 'test'>, [pack: string, small: string[], large: string[]]> = {
  infra: [INDUSTRIAL, ['building-b', 'building-e', 'building-f'], ['building-l', 'building-m', 'building-n']],
  data: [INDUSTRIAL, ['detail-tank', 'detail-tank-large'], ['building-h', 'building-i', 'building-j', 'building-k', 'building-s']],
  interface: [COMMERCIAL, ['building-a', 'building-b', 'building-c', 'building-d', 'building-e'], ['building-f', 'building-g', 'building-h', 'building-i', 'building-j', 'building-k']],
  config: [INDUSTRIAL, ['solar-panel-flat', 'solar-panel-landscape-group', 'solar-panel-portrait-group'], ['solar-panel-landscape-group', 'solar-panel-portrait-group']],
  docs: [SUBURBAN, ['planter'], ['tree-small', 'tree-large']],
  other: [ROADS, ['dumpster'], ['dumpster']],
  // machine-written code: plain prefab blocks, never a tower with somebody's name on it
  generated: [COMMERCIAL, ['low-detail-building-a', 'low-detail-building-b', 'low-detail-building-c', 'low-detail-building-d'], ['low-detail-building-wide-a', 'low-detail-building-wide-b']],
};
/** Public buildings told apart by file name, so a street of config files is not a street of solar panels. */
const FLAVORS: Record<Exclude<Flavor, 'townhall'>, [pack: string, files: string[], scale?: number]> = {
  depot: [INDUSTRIAL, ['building-o', 'building-p', 'building-q']],          // dependency manifests
  power: [INDUSTRIAL, ['windmill', 'windmill-low', 'water-tower']],         // build and compiler settings
  rules: [ROADS, ['traffic-light', 'road-sign-stop', 'road-sign-warning'], 2.2], // linters and formatters
  ignore: [ROADS, ['dumpster']],                                            // .gitignore and friends
  licence: [ROADS, ['sign-highway-detailed']],                              // LICENSE: a billboard
};
const CONTAINERS = ['shipping-container-a', 'shipping-container-b', 'shipping-container-c'];
const VEHICLES = ['sedan', 'suv', 'taxi', 'truck', 'delivery', 'van'];

function modelSpecs(): Record<string, ModelSpec> {
  const specs: Record<string, ModelSpec> = {};
  for (const f of HOUSES.flat()) specs[f] = { pack: SUBURBAN, file: f, tint: 'suburbanRoof' };
  for (const f of [...BASES, ...BODIES]) specs[f] = stacked(f, 'modularWall');
  for (const f of ['roof-gable', 'roof-flat-top']) specs[f] = stacked(f, 'modularRoof');
  // a garden shed for test files: the same pieces at a third of the size
  specs['shed-body'] = { ...stacked('building-door', 'modularWall'), scale: 0.36 };
  specs['shed-roof'] = { ...stacked('roof-flat-top', 'modularRoof'), scale: 0.36 };
  for (const [group, [pack, small, large]] of Object.entries(FIXED)) {
    for (const f of [...small, ...large]) specs[`${group}:${f}`] = fixed(pack, f);
  }
  for (const [flavor, [pack, files, scale]] of Object.entries(FLAVORS)) {
    for (const f of files) specs[`${flavor}:${f}`] = scale ? { pack, file: f, scale } : fixed(pack, f);
  }
  specs['townhall'] = { pack: COMMERCIAL, file: 'building-n', fit: 1.7, recenter: true };
  specs['lamp'] = { pack: ROADS, file: 'light-square', scale: 1.4 };
  for (const f of CONTAINERS) specs[f] = { ...fixed(INDUSTRIAL, f), fit: 1.1 };
  for (const f of ['tree-small', 'tree-large']) specs[f] = { pack: SUBURBAN, file: f, scale: 1.5 };
  for (const f of ['road-straight', 'road-crossroad', 'road-intersection', 'road-bend', 'road-end']) specs[f] = { pack: ROADS, file: f };
  // street furniture at its true size, a good deal smaller than the traffic light that stands for a linter
  specs['streetlamp'] = { pack: ROADS, file: 'light-curved', scale: 1.2 };
  specs['signal'] = { pack: ROADS, file: 'traffic-light', scale: 1.3 };
  // public spaces: benches, cafe parasols and a fountain. The fountain comes without its water.
  specs['bench'] = { pack: 'mini-skate', file: 'bench', scale: 0.3 };
  specs['parasol'] = { pack: COMMERCIAL, file: 'detail-parasol-a' };
  specs['fountain'] = { pack: 'fantasy-town-kit', file: 'fountain-square', scale: 0.42 };
  Object.assign(specs, SCENERY_MODELS, PUBLIC_MODELS, LIFE_MODELS);
  specs['barrier'] = { pack: ROADS, file: 'construction-barrier', scale: 1.6 };
  specs['cone'] = { pack: ROADS, file: 'construction-cone', scale: 1.6 };
  for (const f of VEHICLES) specs[`car:${f}`] = { pack: CARS, file: f, scale: 0.16, tint: 'vehicleBody' };
  return specs;
}

const LANGUAGE_COLORS: Record<string, string> = {
  Go: '#00add8', TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572a5', Rust: '#dea584',
  Java: '#b07219', Kotlin: '#a97bff', Ruby: '#b0302a', PHP: '#4f5d95', C: '#6e7681', 'C++': '#f34b7d',
  'C#': '#178600', Swift: '#f05138', Shell: '#89e051', HTML: '#e34c26', CSS: '#563d7c', Vue: '#41b883',
  Svelte: '#ff3e00', Dart: '#00b4ab', Scala: '#c22d40', Lua: '#000080', Elixir: '#6e4a7e',
};
export const languageColor = (lang: string | null): string | undefined => LANGUAGE_COLORS[lang ?? ''];
const ROOF_DEFAULT = '#8a93a0';
export const LOT_COLORS = { normal: '#d9d4c7', construction: '#e8bd4f', abandoned: '#a8a391' } as const;
const PARK = '#8cc36c';
const LAWN_DEEP = new THREE.Color('#97c179');
const PAVING = '#e6dfcf';
const WATER = '#6fb6de';
const PLASTER = new THREE.Color('#f4eee2');
const DUST = new THREE.Color('#9d9c95');
const TEST_COLOR = '#c9a27a';
/** a source file with nothing paired to it, when the city is asked to show which those are */
const BARE = '#d8502f';

/** Which pairing the city is asked to show: source files without a test, or without a doc. */
export type Lens = 'tested' | 'documented' | null;

/** FNV-1a. Picks a model variant from the file path, so the same file always gets the same house. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** One placed copy of a model, with the transform it should end up at. s < 0 marks a piece that is not animated. */
type Piece = [pool: InstancePool, id: number, x: number, y: number, z: number, rot: number, s: number];
type AnimKind = 'grow' | 'pop' | 'fall';
interface Anim { pieces: Piece[]; t: number; dur: number; kind: AnimKind }
const MAX_ANIMS = 300;
const GROUND_Y = 0.03;

/** `route` is the points to drive through, `at` the distance along it where each one lies */
interface Vehicle { pool: InstancePool; id: number; route: [number, number][]; at: number[]; t: number; dur: number }

/** Draws the simulation state with Kenney models. Knows nothing about playback or the UI. */
export class CityRenderer {
  readonly pitch: number;
  private readonly blockLots: number;
  private readonly light: boolean;
  private readonly pools = new Map<string, InstancePool>();
  private readonly ground: InstancePool;
  private readonly instances = new Map<number, Piece[]>();
  private anims: Anim[] = [];
  /** seconds a building takes to rise; the caller shortens it when playback is fast */
  animDuration = 0.8;
  private readonly pads = new Map<string, number>();
  private readonly streets: StreetLayer;
  private readonly scenery: Scenery;
  private readonly vehicles: Vehicle[] = [];
  /** public spaces standing now, by the block whose corner they are on */
  private readonly amenities = new Map<string, { kind: Amenity | PublicKind; pieces: [InstancePool, number][] }>();
  private amenitiesDirty = true;
  private amenityWait = 0;
  private shadowsStale = true;
  private readonly life: Life;
  private lens: Lens = null;
  /** lots whose source file has what the lens asks about */
  private covered = new Set<string>();
  private lensStale = false;
  private lensWait = 0;
  /** side of the regions the city is drawn in, 0 when it is drawn whole */
  private readonly region: number;
  private box: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  private readonly color = new THREE.Color();
  private sunDirty = true;

  static async create(scene: THREE.Scene, sim: Sim, city: CityJson, slots: number[], sun: THREE.DirectionalLight, reduceMotion: boolean): Promise<CityRenderer> {
    const assets = new Assets();
    await assets.load(modelSpecs());
    return new CityRenderer(scene, sim, city, slots, sun, reduceMotion, assets);
  }

  private constructor(
    private readonly scene: THREE.Scene,
    private readonly sim: Sim,
    private readonly city: CityJson,
    private readonly slots: number[],
    private readonly sun: THREE.DirectionalLight,
    private readonly reduceMotion: boolean,
    private readonly assets: Assets,
  ) {
    this.blockLots = sim.rules.blockLots;
    this.pitch = this.blockLots * LOT + 1; // a superblock plus one avenue, which is one road tile wide
    this.light = city.paths.length > LIGHT_MODE_PATHS;
    this.region = regionSize(city.paths.length);
    this.ground = new InstancePool(scene, baseBox(), underClouds(new THREE.MeshLambertMaterial({ color: 0xffffff })), 1024, false, 'ground');

    // Land is only ever claimed, never given back, so the end of the history tells where the
    // city will reach. The island and the joined blocks are settled from that, once.
    const last = new Sim(city, sim.rules);
    last.seek(last.length);
    const claimed = last.districts.flatMap((d, i) => d.blocks.map(([bx, bz]) => [bx, bz, i] as [number, number, number]));
    const side = this.blockLots * LOT;
    this.streets = new StreetLayer((key) => this.pool(key), this.ground, this.pitch, side, mergePlan(claimed), (bx, bz) => this.lawn(bx, bz));
    this.scenery = new Scenery(scene, assets, claimed, this.pitch, side);
    this.life = new Life(scene, assets, this.pitch, side, reduceMotion);
  }

  /** bounds of the built-up area in block coordinates, or null while the city is empty */
  bounds(): { minX: number; maxX: number; minZ: number; maxZ: number } | null {
    return this.box;
  }

  private pool(key: string): InstancePool {
    let p = this.pools.get(key);
    if (!p) {
      const model = this.assets.get(key);
      // Cars drive across town, so they are kept together. Everything else is grouped by region:
      // small things are left out far from the camera, buildings become boxes in their own colours.
      // In a city small enough to be drawn whole the region is 0: then all the copies of a model
      // change over together, once the nearest of them is that far from the camera.
      const cell = this.region;
      const detail = key.startsWith('car:') ? { cell: 0 }
        : SMALL.test(key) ? { cell, low: null }
        : SHAPELY.test(key) ? { cell }
        : { cell, low: model.low };
      p = new InstancePool(this.scene, model.geometry, model.material, cell > 0 ? 16 : 32, !NO_SHADOW.test(key), key, detail);
      this.pools.set(key, p);
    }
    return p;
  }

  /**
   * Show which source files have no test, or no doc: those are painted red and the rest of the
   * city is washed out. Null puts the colours back.
   */
  setLens(lens: Lens): void {
    this.lens = lens;
    this.covered = this.coveredLots();
    this.lensStale = false;
    this.redrawAll();
  }

  private coveredLots(): Set<string> {
    const out = new Set<string>();
    if (this.lens === null) return out;
    const want = this.lens === 'documented' ? 'docs' : 'test';
    for (const b of this.sim.buildings.values()) if (b.annex && b.group === want) out.add(lotKey(b.lot));
    return out;
  }

  /** A shed or a garden came or went while a lens is on: repaint the buildings it changes. */
  private refreshLens(): void {
    const now = this.coveredLots();
    const changed = new Set<string>();
    for (const key of now) if (!this.covered.has(key)) changed.add(key);
    for (const key of this.covered) if (!now.has(key)) changed.add(key);
    this.covered = now;
    if (changed.size === 0) return;
    for (const [file, b] of this.sim.buildings) if (!b.annex && changed.has(lotKey(b.lot))) this.drawFile(file);
  }

  /** How far the island reaches, how high its mountains stand, and the box its land stays within. For the sky and the camera. */
  land(): Scenery['extent'] {
    return this.scenery.extent;
  }

  /** How far the built town reaches from the middle of the map. */
  town(): number {
    return this.life.townReach;
  }

  /** Where a district's name belongs: the middle of its blocks, and how many it has. Districts with no block yet are left out. */
  districts(): { name: string; x: number; z: number; blocks: number }[] {
    const out: { name: string; x: number; z: number; blocks: number }[] = [];
    for (const d of this.sim.districts) {
      if (d.blocks.length === 0 || !d.name) continue;
      let x = 0;
      let z = 0;
      for (const [bx, bz] of d.blocks) {
        x += bx;
        z += bz;
      }
      // the name goes on the block nearest the middle, so it never floats over a neighbour
      const mx = x / d.blocks.length;
      const mz = z / d.blocks.length;
      let best = d.blocks[0];
      for (const b of d.blocks) if ((b[0] - mx) ** 2 + (b[1] - mz) ** 2 < (best[0] - mx) ** 2 + (best[1] - mz) ** 2) best = b;
      out.push({ name: d.name, x: best[0] * this.pitch, z: best[1] * this.pitch, blocks: d.blocks.length });
    }
    return out;
  }

  /** Where a file's building stands and how tall it is, in world units; null when it has none. */
  place(file: number): { x: number; z: number; height: number } | null {
    const b = this.sim.buildings.get(file);
    if (!b) return null;
    const [x, z] = this.lotCenter(b.lot);
    return { x, z, height: b.annex ? 0.5 : Math.max(1, b.floors * 0.5 + 0.6) };
  }

  /** The middle of a lot, in world units. */
  lotCenter(l: Pick<Lot, 'bx' | 'bz' | 'x' | 'z'>): [number, number] {
    const mid = (this.blockLots - 1) / 2;
    return [l.bx * this.pitch + (l.x - mid) * LOT, l.bz * this.pitch + (l.z - mid) * LOT];
  }

  /**
   * Lawn of a block: one of five greens, so open land is a patchwork and not one flat colour.
   * Chosen per 2x2 cell of blocks, the unit blocks are joined in, so a joined block is one green.
   */
  private lawn(bx: number, bz: number): THREE.Color {
    const cell = `${Math.floor(bx / 2)},${Math.floor(bz / 2)}`;
    return this.color.set('#a9cd8a').lerp(LAWN_DEEP, (hash(cell) % 5) / 4);
  }

  /** A block gets a grass pad and its streets the first time anything is built on it. The woods that stood there go. */
  private ensureBlock(bx: number, bz: number): void {
    const key = `${bx},${bz}`;
    if (this.pads.has(key)) return;
    const side = this.blockLots * LOT;
    const cx = bx * this.pitch;
    const cz = bz * this.pitch;
    this.pads.set(key, this.ground.add(-1, cx, -0.02, cz, 0, side, 0.04, side, this.lawn(bx, bz)));
    this.sunDirty = true;
    const b = this.box;
    this.box = b
      ? { minX: Math.min(b.minX, bx), maxX: Math.max(b.maxX, bx), minZ: Math.min(b.minZ, bz), maxZ: Math.max(b.maxZ, bz) }
      : { minX: bx, maxX: bx, minZ: bz, maxZ: bz };
    if (bx === 0 && bz === 0 && this.sim.rules.townSquare) this.square();
    this.streets.build(bx, bz);
    this.scenery.clearBlock(bx, bz);
    this.life.addBlock(bx, bz);
  }

  /** The town square in the middle of the centre block: paving, lamps and trees. The town hall comes with the README. */
  private square(): void {
    const side = 2 * LOT;
    this.ground.add(-1, 0, 0, 0, 0, side - 0.1, 0.035, side - 0.1, this.color.set('#e9e2d2'));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.pool('lamp').add(-1, sx * 1.32, 0.035, sz * 1.32, sx > 0 ? Math.PI : 0);
        this.pool('tree-large').add(-1, sx * 1.28, 0.035, sz * 0.7, 0);
        this.pool('tree-small').add(-1, sx * 0.7, 0.035, sz * 1.28, 0);
      }
    }
  }

  /**
   * Public spaces follow density: recount the blocks, ask core where the spaces belong, and
   * add or remove what differs. Runs once a frame at most, and only after a building changed.
   */
  private syncAmenities(dt: number): void {
    // Counting every building is not free in a large city: a few times a second is plenty.
    this.amenityWait -= dt;
    if (!this.amenitiesDirty || this.amenityWait > 0) return;
    this.amenitiesDirty = false;
    this.amenityWait = 0.25;
    const corner = this.blockLots - 1;
    const use = new Map<string, BlockUse>();
    for (const key of this.pads.keys()) {
      const [bx, bz] = key.split(',').map(Number);
      use.set(key, { bx, bz, files: 0, parks: 0, civicTaken: false });
    }
    /** buildings on lots of their own, by district: what public buildings are earned by */
    const residents: number[] = [];
    for (const b of this.sim.buildings.values()) {
      if (!b.annex) residents[b.lot.district] = (residents[b.lot.district] ?? 0) + 1;
      const u = use.get(`${b.lot.bx},${b.lot.bz}`);
      if (!u || b.annex || isSquare(this.sim.rules, b.lot)) continue;
      if (b.lot.x === corner && b.lot.z === corner) {
        u.civicTaken = true;
        continue;
      }
      u.files++;
      if (b.group === 'docs') u.parks++;
    }
    // Public buildings: one per so many buildings in a district, on the square layout set aside.
    const want = new Map<string, { bx: number; bz: number; kind: Amenity | PublicKind }>();
    for (const pub of planPublic(this.sim.rules, this.sim.districts, (d) => residents[d] ?? 0)) {
      const u = use.get(`${pub.bx},${pub.bz}`);
      if (!u) continue; // nothing built on that block yet
      u.reserved = 4;
      if (pub.built) want.set(`pub:${pub.bx},${pub.bz}`, pub);
    }
    for (const a of planAmenities(this.sim.rules, use.values())) want.set(`${a.bx},${a.bz}`, a);

    for (const [key, drawn] of this.amenities) {
      if (want.get(key)?.kind === drawn.kind) continue;
      for (const [pool, id] of drawn.pieces) pool.release(id);
      this.amenities.delete(key);
    }
    for (const [key, a] of want) {
      if (this.amenities.has(key)) continue;
      const pieces = a.kind === 'pocket' || a.kind === 'square' ? this.drawAmenity(a.bx, a.bz, a.kind) : this.drawPublic(a.bx, a.bz, a.kind);
      this.amenities.set(key, { kind: a.kind, pieces });
    }
  }

  /** A public building on the square in the middle of a block: paving, the building, trees and benches. */
  private drawPublic(bx: number, bz: number, kind: PublicKind): [InstancePool, number][] {
    const cx = bx * this.pitch;
    const cz = bz * this.pitch;
    const pieces: [InstancePool, number][] = [];
    const side = 2 * LOT - 0.1;
    pieces.push([this.ground, this.ground.add(-1, cx, 0, cz, 0, side, 0.035, side, this.color.set(PAVING))]);
    const y = 0.035;
    const put = (key: string, x: number, py: number, z: number, rot = 0, s = 1): void => {
      const pool = this.pool(key);
      pieces.push([pool, pool.add(-1, cx + x, y + py, cz + z, rot, s, s, s)]);
    };
    // the building stands toward the back of the square, leaving a forecourt
    for (const [key, x, py, z, rot] of publicPieces(kind)) put(key, x, py, z - 0.35, rot);
    for (const sx of [-1, 1]) {
      put('tree-large', sx * 1.25, 0, -1.2, sx, 0.8);
      put('tree-small', sx * 1.25, 0, 1.2, sx + 2, 0.75);
      put('bench', sx * 0.7, 0, 1.15, Math.PI);
      put('streetlamp', sx * 1.3, 0, 0.5, sx > 0 ? Math.PI / 2 : -Math.PI / 2);
    }
    return pieces;
  }

  /** A public space on the civic corner of a block. Belongs to no file, so it cannot be picked. */
  private drawAmenity(bx: number, bz: number, kind: Amenity): [InstancePool, number][] {
    const corner = this.blockLots - 1;
    const [cx, cz] = this.lotCenter({ bx, bz, x: corner, z: corner });
    const pieces: [InstancePool, number][] = [];
    const put = (key: string, x: number, z: number, rot = 0, s = 1): void => {
      const pool = this.pool(key);
      pieces.push([pool, pool.add(-1, x, 0.03, z, rot, s, s, s)]);
    };
    const tile = LOT - 0.14;
    pieces.push([this.ground, this.ground.add(-1, cx, 0, cz, 0, tile, 0.03, tile, this.color.set(PAVING))]);
    // a bench looks toward +z; turned by rot it looks toward the middle of the lot
    const benches: [number, number, number][] = [[0, -1, 0], [0, 1, Math.PI], [-1, 0, Math.PI / 2], [1, 0, -Math.PI / 2]];
    if (kind === 'square') {
      put('fountain', cx, cz);
      // the water the model was loaded without: a flat slab inside the basin
      pieces.push([this.ground, this.ground.add(-1, cx, 0.03, cz, 0, 0.57, 0.058, 0.57, this.color.set(WATER))]);
      for (const [dx, dz, rot] of benches) put('bench', cx + dx * 0.57, cz + dz * 0.57, rot);
      put('tree-small', cx - 0.55, cz - 0.55, 1, 0.6);
      put('tree-small', cx + 0.55, cz + 0.55, 2, 0.6);
      put('streetlamp', cx + 0.58, cz - 0.58, Math.PI / 4);
    } else {
      // a pocket park: two benches facing each other under a tree, a pair of parasols, a lamp
      put('tree-large', cx - 0.3, cz - 0.05, 0, 0.7);
      put('bench', cx - 0.3, cz - 0.5, 0);
      put('bench', cx - 0.3, cz + 0.45, Math.PI);
      put('parasol', cx + 0.35, cz - 0.3, 0.4);
      put('parasol', cx + 0.4, cz + 0.32, 2);
      put('tree-small', cx + 0.02, cz + 0.52, 1, 0.55);
      put('streetlamp', cx + 0.58, cz + 0.02, -Math.PI / 2);
    }
    return pieces;
  }

  clearFile(file: number): void {
    const list = this.instances.get(file);
    if (!list) return;
    this.anims = this.anims.filter((a) => a.pieces !== list);
    for (const [pool, id] of list) pool.release(id);
    this.instances.delete(file);
  }

  /** Let a demolished building sink into the ground instead of vanishing. */
  private demolish(file: number): void {
    this.amenitiesDirty = true;
    const list = this.instances.get(file);
    if (!list) return;
    this.instances.delete(file);
    this.anims = this.anims.filter((a) => a.pieces !== list);
    if (this.reduceMotion || this.anims.length >= MAX_ANIMS) {
      for (const [pool, id] of list) pool.release(id);
      return;
    }
    this.anims.push({ pieces: list, t: 0, dur: this.animDuration * 0.7, kind: 'fall' });
  }

  private animate(list: Piece[], kind?: AnimKind): void {
    if (!kind || this.reduceMotion || this.anims.length >= MAX_ANIMS) return;
    this.anims.push({ pieces: list, t: 0, dur: kind === 'pop' ? this.animDuration * 0.5 : this.animDuration, kind });
    this.pose(list, kind, 0);
  }

  /** Squash every piece of a building toward the ground by the same factor. */
  private pose(list: Piece[], kind: AnimKind, t: number): void {
    let e: number;
    if (kind === 'grow') {
      const u = t - 1; // ease out with a small overshoot, so the building lands with a bounce
      e = 1 + 2.2 * u * u * u + 1.2 * u * u;
    } else if (kind === 'pop') {
      e = 1 + 0.1 * Math.sin(Math.PI * t);
    } else {
      e = 1 - t * t;
    }
    e = Math.max(0.001, e);
    for (const [pool, id, x, y, z, rot, sc] of list) {
      if (sc < 0) continue;
      pool.move(id, x, GROUND_Y + (y - GROUND_Y) * e, z, rot, sc, sc * e, sc);
    }
  }

  /** Redraw one file from the simulation state. Cheap enough to do on every change. */
  drawFile(file: number, anim?: 'grow' | 'pop'): void {
    this.amenitiesDirty = true;
    this.clearFile(file);
    const b = this.sim.buildings.get(file);
    if (!b) return;
    this.ensureBlock(b.lot.bx, b.lot.bz);

    const path = this.city.paths[file];
    const h = hash(path);
    const [cx, cz] = this.lotCenter(b.lot);
    const abandoned = b.status === 'abandoned';
    const list: Piece[] = [];
    const put = (key: string, x: number, y: number, z: number, rot = 0, color?: THREE.Color, s = 1): void => {
      const pool = this.pool(key);
      list.push([pool, pool.add(file, x, y, z, rot, s, s, s, color), x, y, z, rot, s]);
    };
    // every colour is knocked back toward plaster so it reads as paint, not plastic
    // Under a lens, a source file with nothing paired to it is painted in one loud colour and everything else is washed out.
    const bare = this.lens !== null && !b.annex && b.group === 'code' && !this.covered.has(lotKey(b.lot));
    const paint = (hex: string, soften: number): THREE.Color => {
      if (bare) return this.color.set(BARE);
      this.color.set(hex).lerp(PLASTER, soften);
      if (abandoned) this.color.lerp(DUST, 0.75);
      if (this.lens !== null) this.color.lerp(PLASTER, 0.6);
      return this.color;
    };
    const authorPaint = (author: number): THREE.Color => paint(authorColor(this.slots[author]), 0.35);
    const roofPaint = (): THREE.Color => paint(languageColor(languageOf(path)) ?? ROOF_DEFAULT, 0.12);
    // rows of a block face each other across their shared street
    const facing = b.lot.z % 2 === 0 ? 0 : Math.PI;

    if (b.annex) {
      const back = facing === 0 ? -1 : 1;
      if (b.group === 'docs') {
        // a doc about the file on this lot: a garden at a front corner, larger for a longer text
        const x = cx + (b.slot === 4 ? 0.56 : -0.56);
        const z = cz - back * 0.56;
        list.push([this.ground, this.ground.add(file, x, 0.03, z, 0, 0.36, 0.012, 0.36, this.color.set(abandoned ? LOT_COLORS.abandoned : PARK)), 0, 0, 0, 0, -1]);
        put(b.tier >= 2 ? 'tree-large' : 'tree-small', x, 0.04, z, h % 6, undefined, 0.55 + 0.07 * Math.min(b.tier, 4));
        if (b.tier >= 3) put('tree-small', x - Math.sign(x - cx) * 0.3, 0.04, z, (h >>> 3) % 6, undefined, 0.55);
      } else {
        // a test of the file on this lot: a shed along the back, up to three side by side
        const x = cx + [0.5, -0.5, 0][b.slot - 1];
        const z = cz + back * 0.54;
        put('shed-body', x, 0.03, z, facing, paint(TEST_COLOR, 0.2));
        put('shed-roof', x, 0.03 + 0.625 * 0.36, z, facing, paint(TEST_COLOR, 0));
      }
      this.instances.set(file, list);
      this.animate(list, anim);
      return;
    }

    const flavor = flavorOf(path, b.group);
    if (flavor === 'townhall' && isSquare(this.sim.rules, b.lot)) {
      // the root README: the town hall, in the middle of the square, growing a little with the text
      const s = 1 + 0.05 * (b.tier - 1);
      put('townhall', 0, 0.035, 0, 0, undefined, s);
      this.instances.set(file, list);
      this.animate(list, anim);
      return;
    }

    // Docs are parks: grass to the very edge of the lot, so neighbouring docs merge into one green.
    const park = b.group === 'docs' && !flavor;
    const tile = park ? LOT : LOT - 0.14;
    const ground = park && b.status !== 'construction' ? PARK : LOT_COLORS[b.status];
    list.push([this.ground, this.ground.add(file, cx, 0, cz, 0, tile, 0.03, tile, this.color.set(ground)), 0, 0, 0, 0, -1]);
    const y = 0.03;

    if (b.group === 'code' && b.tier <= 2 && !this.light) {
      const options = HOUSES[b.tier - 1];
      // no trees for decoration here: a tree in a yard means a doc about the file
      put(options[h % options.length], cx, y, cz, facing, roofPaint());
    } else if (b.group === 'code') {
      this.stack(b.floorAuthors, b.tier, cx, y, cz, facing, h, put, authorPaint, roofPaint);
    } else if (b.group === 'test') {
      // a test file with nothing to stand beside: a larger shed on a lot of its own
      put('building-door', cx, y, cz, facing, paint(TEST_COLOR, 0.2));
      put('roof-flat-top', cx, y + FLOOR_H, cz, facing, paint(TEST_COLOR, 0));
    } else if (flavor && flavor !== 'townhall') {
      const [, files] = FLAVORS[flavor];
      if (flavor === 'rules') {
        // a traffic light and a sign or two: the rules of the road
        put(`rules:${files[0]}`, cx - 0.3, y, cz + 0.25, facing);
        put(`rules:${files[1 + (h % 2)]}`, cx + 0.3, y, cz - 0.2, facing + Math.PI / 2);
        if (b.tier >= 2) put(`rules:${files[2 - (h % 2)]}`, cx + 0.05, y, cz + 0.45, facing);
      } else if (flavor === 'ignore') {
        put('ignore:dumpster', cx - (b.tier >= 2 ? 0.32 : 0), y, cz, facing, undefined, 1.3);
        if (b.tier >= 2) put('ignore:dumpster', cx + 0.36, y, cz + 0.1, facing + 0.3, undefined, 1.3);
      } else {
        put(`${flavor}:${files[h % files.length]}`, cx, y, cz, facing);
      }
    } else if (b.group === 'infra' && /dockerfile/i.test(path)) {
      put(CONTAINERS[h % CONTAINERS.length], cx, y, cz, facing + Math.PI / 2);
    } else if (b.group === 'docs') {
      // a short note is a planter under a tree; longer documents grow into a grove
      const trees = b.tier + 1;
      if (b.tier <= 2) put('docs:planter', cx + 0.3, y, cz - 0.25, facing);
      for (let i = 0; i < trees; i++) {
        // scattered, not ringed: positions come from the path hash so the park never reshuffles
        const r1 = ((h >>> (i * 3)) & 7) / 7 - 0.5;
        const r2 = ((h >>> (i * 3 + 9)) & 7) / 7 - 0.5;
        put((h >>> i) & 1 ? 'tree-large' : 'tree-small', cx + r1 * 1.05, y, cz + r2 * 1.05, i + (h % 5), undefined, 0.85 + ((h >>> (i + 4)) & 3) * 0.1);
      }
    } else {
      const [, small, large] = FIXED[b.group as keyof typeof FIXED];
      const options = b.tier <= 2 ? small : large;
      put(`${b.group}:${options[h % options.length]}`, cx, y, cz, facing);
    }

    if (b.status === 'construction') {
      const front = facing === 0 ? 0.62 : -0.62;
      put('barrier', cx - 0.45, y, cz + front, Math.PI / 2);
      put('barrier', cx + 0.45, y, cz + front, Math.PI / 2);
      put('cone', cx, y, cz + front);
    }
    this.instances.set(file, list);
    this.animate(list, anim);
  }

  /** A code building from tier 3 up: one tinted storey per floor, a roof in the language colour. */
  private stack(
    authors: number[], tier: number, cx: number, y: number, cz: number, facing: number, h: number,
    put: (key: string, x: number, y: number, z: number, rot?: number, color?: THREE.Color) => void,
    authorPaint: (author: number) => THREE.Color, roofPaint: () => THREE.Color,
  ): void {
    const wide = tier >= 4;
    const lean = tier === 6 ? 0.012 : 0;
    // In a 2x2 block each piece is turned so its one windowed side faces outward.
    const quads: [number, number, number][] = wide
      ? [[1, 1, 0], [1, -1, Math.PI / 2], [-1, -1, Math.PI], [-1, 1, -Math.PI / 2]]
      : [[0, 0, facing]];
    const off = MODULE / 2;
    authors.forEach((author, floor) => {
      quads.forEach(([qx, qz, rot], q) => {
        const list = floor === 0 && q === 0 ? BASES : BODIES;
        const key = list[(h + floor * 3 + q) % list.length];
        put(key, cx + qx * off + floor * lean, y + floor * FLOOR_H, cz + qz * off, rot, authorPaint(author));
      });
    });
    const top = authors.length;
    for (const [qx, qz, rot] of quads) {
      put(wide ? 'roof-flat-top' : 'roof-gable', cx + qx * off + (top - 1) * lean, y + top * FLOOR_H, cz + qz * off, rot, roofPaint());
    }
  }

  redrawAll(): void {
    this.covered = this.coveredLots();
    this.life.reset();
    for (const pool of this.pools.values()) pool.clear();
    this.ground.clear();
    this.vehicles.length = 0;
    this.anims = [];
    this.instances.clear();
    this.pads.clear();
    this.box = null;
    this.streets.clear();
    this.scenery.reset();
    this.amenities.clear();
    this.amenitiesDirty = true;
    this.amenityWait = 0;
    this.sunDirty = true;
    for (const file of this.sim.buildings.keys()) this.drawFile(file);
  }

  // ---- vehicles: Car Kit models in the author's colour, driving the streets from one building to another ----
  private spawn(author: number, from: Lot, to: Lot): void {
    if (this.reduceMotion || this.vehicles.length >= MAX_VEHICLES) return; // over the cap: dropped, never queued
    const line = this.streets.drive(from, to, this.blockLots, LOT);
    if (!line || line.length < 2) return; // same spot, or no road between the two yet

    const route = keepRight(line, 0.2);

    const at = [0];
    for (let n = 1; n < route.length; n++) {
      at.push(at[n - 1] + Math.abs(route[n][0] - route[n - 1][0]) + Math.abs(route[n][1] - route[n - 1][1]));
    }
    const [ax, az] = route[0];
    const pick = (((author + Math.round(ax + az)) % VEHICLES.length) + VEHICLES.length) % VEHICLES.length;
    const pool = this.pool(`car:${VEHICLES[pick]}`);
    const id = pool.add(-1, ax, 0.02, az, 0, 1, 1, 1, this.color.set(authorColor(this.slots[author])).lerp(PLASTER, 0.15));
    this.vehicles.push({ pool, id, route, at, t: 0, dur: Math.min(2.4, 0.6 + at[at.length - 1] / 26) });
  }

  /** True while something that stands for a change is in motion: a building going up or coming down, a car, a worker, fireworks. */
  get busy(): boolean {
    return this.anims.length > 0 || this.vehicles.length > 0 || this.life.busy;
  }

  /** The cars on the road right now: the points each drives through and how far along it is, 0 to 1. For checks. */
  cars(): { route: [number, number][]; t: number }[] {
    return this.vehicles.map((v) => ({ route: v.route, t: v.t }));
  }

  /**
   * Take in the ops of one commit. `dirty` collects files to redraw this frame; `fresh` those
   * that were just built and `bumped` those that changed size, so the caller can animate them.
   */
  apply(ops: Op[], dirty: Set<number>, fresh: Set<number>, bumped: Set<number>, onLandmark: (tag: string) => void): void {
    for (const op of ops) {
      switch (op.t) {
        case 'build':
          fresh.add(op.file);
          dirty.add(op.file);
          if (op.annex && this.lens !== null) this.lensStale = true;
          this.life.site(...this.lotCenter(op.lot));
          break;
        case 'floors': case 'tier': {
          bumped.add(op.file);
          dirty.add(op.file);
          const raised = op.t === 'floors' ? this.sim.buildings.get(op.file) : undefined;
          if (raised) this.life.site(...this.lotCenter(raised.lot));
          break;
        }
        case 'status':
          dirty.add(op.file);
          break;
        case 'demolish':
          this.demolish(op.file);
          fresh.delete(op.file);
          dirty.add(op.file);
          if (this.lens !== null) this.lensStale = true;
          break;
        case 'rename':
          dirty.add(op.file);
          dirty.add(op.to);
          break;
        case 'move':
          this.spawn(op.by, op.from, op.to);
          break;
        case 'vehicle':
          this.spawn(op.author, op.fromLot, op.toLot);
          break;
        case 'landmark':
          this.life.celebrate(0, 0); // over the town square
          onLandmark(op.tag);
          break;
      }
    }
  }

  update(dt: number): void {
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      a.t += dt / a.dur;
      if (a.t < 1) {
        this.pose(a.pieces, a.kind, a.t);
        continue;
      }
      if (a.kind === 'fall') for (const [pool, id] of a.pieces) pool.release(id);
      else this.pose(a.pieces, 'pop', 0); // settle exactly on the final transform
      this.anims.splice(i, 1);
    }

    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      v.t += dt / v.dur;
      if (v.t >= 1) {
        v.pool.release(v.id);
        this.vehicles.splice(i, 1);
        continue;
      }
      // find the leg of the route the car is on
      const along = v.t * v.at[v.at.length - 1];
      let leg = 1;
      while (leg < v.at.length - 1 && v.at[leg] < along) leg++;
      const [x0, z0] = v.route[leg - 1];
      const [x1, z1] = v.route[leg];
      const dx = Math.sign(x1 - x0);
      const dz = Math.sign(z1 - z0);
      const done = along - v.at[leg - 1];
      // cars face +Z; the route already runs down the right-hand lane
      v.pool.move(v.id, x0 + dx * done, 0.02, z0 + dz * done, Math.atan2(dx, dz));
    }
    if (!this.reduceMotion) this.scenery.drift(dt);
    this.life.update(dt);
    this.lensWait -= dt;
    if (this.lensStale && this.lensWait <= 0) {
      this.lensStale = false;
      this.lensWait = 0.4;
      this.refreshLens();
    }
    this.syncAmenities(dt);
    if (this.aimSun()) this.shadowsStale = true;
    if (this.scenery.flush()) this.shadowsStale = true;
    this.ground.flush();
    for (const pool of this.pools.values()) if (pool.flush()) this.shadowsStale = true;
  }

  /**
   * Draw in full what is within `far` of the eye and cheaply what is beyond. Call once a frame,
   * after update.
   */
  focus(eye: THREE.Vector3, far: number): void {
    this.life.watch(eye);
    for (const pool of this.pools.values()) if (pool.focus(eye, far)) this.shadowsStale = true;
  }

  /** True once after anything that casts a shadow has changed: time to draw the shadows again. */
  takeShadowsStale(): boolean {
    const stale = this.shadowsStale;
    this.shadowsStale = false;
    return stale;
  }

  /** What is being asked of the graphics card as things stand, shadows not counted. For checks. */
  load(): { triangles: number; draws: number } {
    const total = this.ground.load();
    for (const pool of this.pools.values()) {
      const l = pool.load();
      total.triangles += l.triangles;
      total.draws += l.draws;
    }
    return total;
  }

  /** Keep the shadow camera tight around the city so shadows stay sharp as it grows. */
  private aimSun(): boolean {
    const b = this.bounds();
    if (!this.sunDirty || !b) return false;
    this.sunDirty = false;
    const cx = ((b.minX + b.maxX) / 2) * this.pitch;
    const cz = ((b.minZ + b.maxZ) / 2) * this.pitch;
    const r = (Math.hypot(b.maxX - b.minX + 1, b.maxZ - b.minZ + 1) / 2) * this.pitch + 4;
    this.sun.target.position.set(cx, 0, cz);
    this.sun.position.set(cx + r * 0.7, r * 1.1 + 12, cz + r * 0.35);
    const cam = this.sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
    cam.near = 1;
    cam.far = r * 4 + 40;
    cam.updateProjectionMatrix();
    return true;
  }

  /** File under the pointer ray, or -1. */
  pick(raycaster: THREE.Raycaster): number {
    const meshes: THREE.Object3D[] = [];
    this.ground.pickable(meshes);
    for (const pool of this.pools.values()) pool.pickable(meshes);
    for (const hit of raycaster.intersectObjects(meshes, false)) {
      const owner = InstancePool.ownerOf(hit);
      if (owner >= 0) return owner;
    }
    return -1;
  }
}
