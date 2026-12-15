import * as THREE from 'three';
import type { Assets, ModelSpec } from './assets.ts';
import { InstancePool } from './pool.ts';
import { underClouds } from './sky.ts';

/**
 * The land the city stands on: an island with a beach, hills, a mountain range behind the
 * city and forest on whatever is not built yet. Shaped once, from the land the city will
 * have claimed by the end of the history, so nothing shifts during playback.
 * None of it says anything about a file.
 */

/** level the city stands on, a little under the road tiles */
const GROUND = -0.03;
/** sea level, relative to the ground */
const SHORE = -0.42;
/** how far the sea bed drops below the shore line */
const DEPTH = 2.6;
/** flat land kept around the last block before the hills start */
const FLAT = 4;
const MAX_TREES = 2400;

const NATURE = 'road-block-kit';
const BOATS = 'watercraft-kit';
// mostly the two Suburban trees, at 42 triangles each: a forest must stay cheap
const BROADLEAF = ['tree-small', 'tree-large', 'tree-large', 'tree-small', 'wild:tree'];
const PINES = ['wild:tree-pine', 'tree-small', 'wild:tree-pine-tall'];
const VESSELS = ['wild:ship-cargo-a', 'wild:boat-tug-a', 'wild:boat-sail-a'];

/** Models only the scenery uses. The two Suburban trees are shared with the city. */
export const SCENERY_MODELS: Record<string, ModelSpec> = {
  'wild:tree': { pack: NATURE, file: 'tree' },
  'wild:tree-pine': { pack: NATURE, file: 'tree-pine' },
  'wild:tree-pine-tall': { pack: NATURE, file: 'tree-pine-tall' },
  'wild:ship-cargo-a': { pack: BOATS, file: 'ship-cargo-a', scale: 0.45 },
  'wild:boat-tug-a': { pack: BOATS, file: 'boat-tug-a', scale: 0.45 },
  'wild:boat-sail-a': { pack: BOATS, file: 'boat-sail-a', scale: 0.45 },
};

const COLORS = {
  meadow: new THREE.Color('#8fbd72'),
  lawn: new THREE.Color('#b4d488'),
  dry: new THREE.Color('#c9cf8b'),
  sand: new THREE.Color('#efe3b6'),
  shallows: new THREE.Color('#d6cf9c'),
  deep: new THREE.Color('#2f7ea6'),
  alpine: new THREE.Color('#7da765'),
  rock: new THREE.Color('#857f76'),
  scree: new THREE.Color('#6d6962'),
  snow: new THREE.Color('#f4f6f7'),
};

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 0..1 from a grid cell. No Math.random anywhere: the same repository always gets the same island. */
function hash2(x: number, z: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1);
  // two rounds: with one, neighbouring cells came out close together and trees stood in clumps
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function noise(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash2(xi, zi);
  const b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1);
  const d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x, z);
    norm += amp;
    amp *= 0.5;
    x *= 2;
    z *= 2;
  }
  return sum / norm;
}

/** a superblock by its grid position; anything after the two coordinates is ignored */
type Block = readonly [bx: number, bz: number, ...rest: number[]];

/** Ridged noise: creases where the plain noise crosses its middle, which reads as mountain ridges. */
function ridged(x: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(2 * noise(x, z) - 1);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    x *= 2.1;
    z *= 2.1;
  }
  return sum / norm;
}

/** Height of the land above the level the city stands on, as a function of position. */
export interface Island {
  height(x: number, z: number): number;
  /** distance to the nearest claimed block, 0 inside one */
  distance(x: number, z: number): number;
  /** height of the mountain range */
  peak: number;
  min: [x: number, z: number];
  max: [x: number, z: number];
  /** the box the land above water stays within; `min` and `max` take in the slope under the sea as well */
  shore: { min: [x: number, z: number]; max: [x: number, z: number] };
  /** the box of the blocks the city claims, and a strip of open land round it: all of it above water, whichever way the coast wanders */
  town: { min: [x: number, z: number]; max: [x: number, z: number] };
}

/**
 * Shape the island around the given blocks. Flat under the city and a little beyond, rolling
 * hills further out, a range on the far side from the default camera, then beach and sea.
 */
export function shapeIsland(blocks: readonly Block[], pitch: number): Island {
  const list: readonly Block[] = blocks.length > 0 ? blocks : [[0, 0]];
  const half = pitch / 2;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [bx, bz] of list) {
    minX = Math.min(minX, bx * pitch - half); maxX = Math.max(maxX, bx * pitch + half);
    minZ = Math.min(minZ, bz * pitch - half); maxZ = Math.max(maxZ, bz * pitch + half);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const radius = Math.max(maxX - minX, maxZ - minZ) / 2;
  /** how far the coast lies from the city */
  const coast = Math.min(40, Math.max(14, radius * 0.35));
  const peak = Math.min(22, Math.max(6, radius * 0.3));
  const BACK = -Math.SQRT1_2; // the range stands toward -x, -z: behind the city as the camera first sees it

  const distance = (x: number, z: number): number => {
    let best = Infinity;
    for (const [bx, bz] of list) {
      const dx = Math.max(0, Math.abs(x - bx * pitch) - half);
      const dz = Math.max(0, Math.abs(z - bz * pitch) - half);
      const d = dx * dx + dz * dz;
      if (d < best) {
        best = d;
        if (d === 0) return 0;
      }
    }
    return Math.sqrt(best);
  };

  const height = (x: number, z: number): number => {
    const d = distance(x, z);
    if (d <= FLAT) return 0;
    const len = Math.hypot(x - cx, z - cz) || 1;
    const behind = smooth(0.45, 0.95, ((x - cx) * BACK + (z - cz) * BACK) / len);
    // the coast wanders in and out, and the land reaches much further where the mountains stand
    const shore = coast * (0.7 + 0.7 * fbm(x * 0.018 + 11, z * 0.018 + 5, 3)) + behind * coast * 2.2;
    const u = (d - FLAT) / (shore - FLAT);
    if (u >= 1) return SHORE - Math.min(DEPTH, (d - shore) * 0.16);
    const beach = SHORE * smooth(0.72, 1, u);
    const inland = 1 - smooth(0.6, 0.92, u);
    const hills = 2.4 * smooth(0, 0.3, u) * inland * fbm(x * 0.06, z * 0.06, 3) ** 1.6;
    // foothills first, then ridges and single summits rather than one flat-topped block
    const rise = behind * smooth(FLAT + 2, FLAT + 2 + coast * 1.1, d) * (1 - smooth(0.72, 0.97, u));
    const range = rise * peak * (0.1 + 1.5 * ridged(x * 0.045 + 40, z * 0.045 + 7, 4) * (0.55 + 0.9 * fbm(x * 0.02 + 3, z * 0.02 + 90, 2)));
    return beach + hills + range;
  };

  const sea = FLAT + coast * 1.4 + DEPTH / 0.16 + 4;
  return {
    height, distance, peak,
    min: [minX - sea - coast * 2.2, minZ - sea - coast * 2.2],
    max: [maxX + sea, maxZ + sea],
    // the coast lies at most 1.4 coasts out, and 2.2 more where the mountains stand
    shore: { min: [minX - coast * 3.6, minZ - coast * 3.6], max: [maxX + coast * 1.4, maxZ + coast * 1.4] },
    // the coast is never nearer than 0.7 coasts; the corners of this box are 0.57 out
    town: { min: [minX - coast * 0.4, minZ - coast * 0.4], max: [maxX + coast * 0.4, maxZ + coast * 0.4] },
  };
}

/**
 * Grass in patches, sand at the water, the sea bed fading to deep blue. Up the range the
 * grass darkens, steep faces turn to rock and the tops carry snow where it can lie.
 * `steep` is rise over run.
 */
function landColor(peak: number, x: number, z: number, e: number, steep: number, out: THREE.Color): THREE.Color {
  if (e < SHORE) return out.copy(COLORS.shallows).lerp(COLORS.deep, smooth(0, 1.4, SHORE - e));
  const t = e / peak;
  out.copy(COLORS.meadow).lerp(COLORS.lawn, fbm(x * 0.035 + 3, z * 0.035 + 9, 3));
  out.lerp(COLORS.dry, 0.8 * smooth(0.52, 0.72, fbm(x * 0.02 + 70, z * 0.02 + 20, 2)));
  out.lerp(COLORS.alpine, smooth(0.1, 0.28, t));
  const bare = Math.max(smooth(0.42, 0.68, t), smooth(0.55, 1.1, steep) * smooth(0.12, 0.25, t));
  out.lerp(COLORS.rock, bare).lerp(COLORS.scree, bare * smooth(0.4, 0.7, noise(x * 0.4, z * 0.4)));
  out.lerp(COLORS.snow, smooth(0.78, 0.92, t) * (1 - 0.7 * smooth(1, 1.8, steep)));
  return out.lerp(COLORS.sand, 1 - smooth(-0.2, -0.08, e));
}

type Tree = [pool: InstancePool, x: number, y: number, z: number, rot: number, s: number];

export class Scenery {
  private readonly island: Island;
  private readonly pools = new Map<string, InstancePool>();
  private readonly afloat: { pool: InstancePool; id: number; at: [number, number, number, number]; phase: number }[] = [];
  private clock = 0;
  /** trees standing on land the city will build on, by block, and the ids of those still standing */
  private readonly wild = new Map<string, { trees: Tree[]; ids: number[] | null }>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: Assets,
    blocks: readonly Block[],
    private readonly pitch: number,
    private readonly side: number,
  ) {
    this.island = shapeIsland(blocks, pitch);
    this.buildLand();
    this.buildSea();
    this.plantForest();
    this.plantBlocks(blocks);
    this.launchBoats();
    this.reset();
  }

  private pool(key: string, shadows: boolean): InstancePool {
    const k = `${key}:${shadows}`;
    let p = this.pools.get(k);
    if (!p) {
      const model = this.assets.get(key);
      // Drawn whole, never by region: the woods are a few kinds of tree spread over the whole island,
      // and a region would cost more in draw calls than it saves in trees not drawn.
      p = new InstancePool(this.scene, model.geometry, model.material, 64, shadows, `scenery:${key}`);
      this.pools.set(k, p);
    }
    return p;
  }

  private buildLand(): void {
    const { min, max } = this.island;
    const w = max[0] - min[0];
    const d = max[1] - min[1];
    // facets of about a unit and a quarter, fewer on a very large island
    const cell = Math.max(1.25, Math.max(w, d) / 190);
    const nx = Math.ceil(w / cell);
    const nz = Math.ceil(d / cell);
    const row = nx + 1;
    const position = new Float32Array(row * (nz + 1) * 3);
    const color = new Float32Array(row * (nz + 1) * 3);
    const high = new Float32Array(row * (nz + 1));
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) high[j * row + i] = this.island.height(min[0] + (i / nx) * w, min[1] + (j / nz) * d);
    }
    const c = new THREE.Color();
    let p = 0;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = min[0] + (i / nx) * w;
        const z = min[1] + (j / nz) * d;
        const e = high[j * row + i];
        // slope from the neighbours on the grid
        const ex = high[j * row + Math.min(nx, i + 1)] - high[j * row + Math.max(0, i - 1)];
        const ez = high[Math.min(nz, j + 1) * row + i] - high[Math.max(0, j - 1) * row + i];
        position[p] = x; position[p + 1] = GROUND + e; position[p + 2] = z;
        landColor(this.island.peak, x, z, e, Math.hypot(ex / (2 * w / nx), ez / (2 * d / nz)), c);
        color[p] = c.r; color[p + 1] = c.g; color[p + 2] = c.b;
        p += 3;
      }
    }
    const index = new Uint32Array(nx * nz * 6);
    let q = 0;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * row + i;
        const b = a + 1;
        const e = a + row;
        const f = e + 1;
        index[q++] = a; index[q++] = e; index[q++] = b;
        index[q++] = b; index[q++] = e; index[q++] = f;
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    // flat shading gives the hills the same faceted look as the models
    const land = new THREE.Mesh(geometry, underClouds(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));
    land.receiveShadow = true;
    this.scene.add(land);
  }

  private buildSea(): void {
    const plane = (y: number, material: THREE.Material): void => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = y;
      this.scene.add(mesh);
    };
    // open water beyond the island: the bed at the depth the island's slope ends on
    plane(GROUND + SHORE - DEPTH - 0.02, underClouds(new THREE.MeshLambertMaterial({ color: COLORS.deep })));
    // see-through, so the sand shows in the shallows and fades with depth
    plane(GROUND + SHORE, underClouds(new THREE.MeshLambertMaterial({ color: '#3d9bd4', transparent: true, opacity: 0.74 })));
  }

  /** Forest outside the city: thick where the noise says so, thin near town, pines up the slopes. */
  private plantForest(): void {
    const { min, max, peak } = this.island;
    const step = 1.8;
    const found: [x: number, z: number, e: number, pick: number][] = [];
    for (let gz = Math.floor(min[1] / step); gz * step < max[1]; gz++) {
      for (let gx = Math.floor(min[0] / step); gx * step < max[0]; gx++) {
        const x = (gx + hash2(gx, gz * 3 + 1)) * step;
        const z = (gz + hash2(gx * 5 + 2, gz)) * step;
        const d = this.island.distance(x, z);
        if (d < 1.2) continue; // land the city will build on is planted block by block
        const e = this.island.height(x, z);
        if (e < -0.06 || e > peak * 0.5) continue;
        const thick = smooth(0.42, 0.6, fbm(x * 0.045 + 17, z * 0.045 + 31, 3));
        const chance = (0.08 + 0.8 * thick) * (d < FLAT + 2 ? 0.45 : 1);
        const pick = hash2(gx * 7 + 3, gz * 11 + 5);
        if (pick < chance) found.push([x, z, e, pick / chance]);
      }
    }
    const keep = Math.min(1, MAX_TREES / found.length);
    for (const [x, z, e, pick] of found) {
      if (pick > keep) continue;
      const n = Math.floor(hash2(Math.round(x * 31), Math.round(z * 17)) * 997);
      const kinds = e > peak * 0.16 || n % 9 === 0 ? PINES : BROADLEAF;
      // larger than in town, so the woods still read as woods from across the island
      const s = 1.2 + (n % 7) * 0.1;
      this.pool(kinds[n % kinds.length], false).add(-1, x, GROUND + e - 0.06, z, n, s, s, s);
    }
  }

  /** Woods on every block the city will claim. They are cleared as the block is built. */
  private plantBlocks(blocks: readonly Block[]): void {
    const reach = this.side / 2 - 0.45;
    for (const [bx, bz] of blocks) {
      const trees: Tree[] = [];
      const count = 5 + Math.floor(hash2(bx * 3 + 1, bz * 3 + 2) * 5);
      for (let n = 0; n < count; n++) {
        const x = bx * this.pitch + (hash2(bx * 13 + n, bz * 7 - n) * 2 - 1) * reach;
        const z = bz * this.pitch + (hash2(bx * 5 - n, bz * 17 + n) * 2 - 1) * reach;
        const pick = Math.floor(hash2(bx + n * 31, bz - n * 19) * 997);
        const kinds = pick % 7 === 0 ? PINES : BROADLEAF;
        trees.push([this.pool(kinds[pick % kinds.length], true), x, GROUND, z, pick, 0.9 + (pick % 5) * 0.1]);
      }
      this.wild.set(`${bx},${bz}`, { trees, ids: null });
    }
  }

  private launchBoats(): void {
    const { min, max } = this.island;
    const cx = (min[0] + max[0]) / 2;
    const cz = (min[1] + max[1]) / 2;
    VESSELS.forEach((key, n) => {
      // out from the middle of the island, on the open side, until the water is deep enough to float in
      const angle = Math.PI / 4 + (n - 1) * 1.05 + (hash2(n, 7) - 0.5) * 0.5;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      for (let r = 0; r < 2000; r += 2) {
        const x = cx + dx * r;
        const z = cz + dz * r;
        if (this.island.height(x, z) > SHORE - 0.9) continue;
        const off = 2 + hash2(n, 3) * 5;
        const pool = this.pool(key, false);
        const at: [number, number, number, number] = [x + dx * off, GROUND + SHORE - 0.03, z + dz * off, hash2(n, 5) * Math.PI * 2];
        this.afloat.push({ pool, id: pool.add(-1, ...at), at, phase: n * 1.7 });
        break;
      }
    });
  }

  /** How far the island reaches from the middle of the map, how high its mountains stand, and the boxes its land and its town stay within. */
  get extent(): { span: number; peak: number; shore: Island['shore']; town: Island['town'] } {
    const { min, max, peak, shore, town } = this.island;
    return { span: Math.max(Math.abs(min[0]), Math.abs(min[1]), Math.abs(max[0]), Math.abs(max[1])), peak, shore, town };
  }

  /** Boats ride the swell: up and down a little, yawing a little, easing along their own heading and back. */
  drift(dt: number): void {
    this.clock += dt;
    const t = this.clock;
    for (const { pool, id, at: [x, y, z, rot], phase } of this.afloat) {
      const along = Math.sin(t * 0.09 + phase) * 2.2;
      pool.move(id, x + Math.sin(rot) * along, y + Math.sin(t * 0.9 + phase) * 0.035, z + Math.cos(rot) * along, rot + Math.sin(t * 0.35 + phase) * 0.05);
    }
  }

  /** A block is being built: its woods go. */
  clearBlock(bx: number, bz: number): void {
    const block = this.wild.get(`${bx},${bz}`);
    if (!block?.ids) return;
    block.ids.forEach((id, n) => block.trees[n][0].release(id));
    block.ids = null;
  }

  /** Back to untouched land, as before the first commit. */
  reset(): void {
    for (const block of this.wild.values()) {
      block.ids ??= block.trees.map(([pool, x, y, z, rot, s]) => pool.add(-1, x, y, z, rot, s, s, s));
    }
  }

  /** True when something that casts a shadow changed. */
  flush(): boolean {
    let changed = false;
    for (const pool of this.pools.values()) changed = pool.flush() || changed;
    return changed;
  }
}
