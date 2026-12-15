import * as THREE from 'three';
import type { Assets, ModelSpec } from './assets.ts';
import { InstancePool } from './pool.ts';

/**
 * What makes the town look lived in: people on the pavements, birds overhead, a worker by a
 * building while it goes up, fireworks over the square when a release lands.
 *
 * The people and the birds stand for nothing. The worker and the fireworks do: something was
 * built or raised just there, and a tag was reached.
 *
 * Nothing here casts a shadow. A shadow that moves would have the shadows of the whole town
 * drawn again every frame.
 */

const PEOPLE = 'mini-characters';
const WALKERS = ['character-male-a', 'character-male-d', 'character-female-b', 'character-female-e'];
/** how tall a person stands, in world units: a storey is half a unit */
const HEIGHT = 0.27;
/** the two halves of a step, as moments of the pack's own walk */
const STEPS = [0.12, 0.52];

export const LIFE_MODELS: Record<string, ModelSpec> = {
  ...Object.fromEntries(WALKERS.flatMap((file) => STEPS.map((at, n) => [`walk:${file}:${n}`, { pack: PEOPLE, file, pose: { clip: 'walk', at } }]))),
  'life:worker': { pack: PEOPLE, file: 'character-worker', pose: { clip: 'idle', at: 0 } },
};

/**
 * Where someone walking round a block is, and which way they face. They keep to the kerb,
 * `out` beyond the edge of the block, and go round in `turn` direction (1 or -1).
 * `along` is how far they have walked, in world units; it wraps round the block.
 */
export function stroll(cx: number, cz: number, side: number, out: number, along: number, turn: 1 | -1): [x: number, z: number, heading: number] {
  const half = side / 2 + out;
  const edge = half * 2;
  let d = ((along % (edge * 4)) + edge * 4) % (edge * 4);
  const leg = Math.floor(d / edge);
  d -= leg * edge;
  // one way round: along -z edge heading +x, down the +x edge heading +z, back along +z heading -x, up the -x edge heading -z
  const [x, z, dx, dz] = (
    [[-half + d, -half, 1, 0], [half, -half + d, 0, 1], [half - d, half, -1, 0], [-half, half - d, 0, -1]] as const
  )[leg];
  // the other way round is the same walk mirrored in x
  return turn === 1 ? [cx + x, cz + z, Math.atan2(dx, dz)] : [cx - x, cz + z, Math.atan2(-dx, dz)];
}

/** A number from 0 to 1 that depends only on the two it is given. */
function chance(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

interface Walker { block: number; file: number; ids: [number, number]; start: number; turn: 1 | -1; pace: number }
interface Worker { id: number; x: number; z: number; rot: number; t: number }
interface Spark { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; life: number }
/** `radius` is a share of how far the town reaches, so the birds circle wider as it grows */
interface Flock { radius: number; height: number; speed: number; phase: number; ids: number[] }

const SPARK_COLORS = ['#f3c84b', '#e2563a', '#6fb6de', '#f6f1e4', '#8fd06c'];

export class Life {
  private readonly blocks: [number, number][] = [];
  private readonly walkers: Walker[] = [];
  private readonly workers: Worker[] = [];
  private readonly sparks: Spark[] = [];
  private readonly flocks: Flock[] = [];
  private readonly pools = new Map<string, InstancePool>();
  private readonly birds: InstancePool;
  private readonly fire: InstancePool;
  private readonly color = new THREE.Color();
  private clock = 0;
  private shells = 0;
  /** how far the town reaches from its middle */
  private reach = 0;
  /** the same, eased, so the birds widen their circle gently */
  private circle = 12;
  private spread = 1;
  /** where the town is being watched from */
  private readonly eye = new THREE.Vector3(0, 40, 0);

  /** True while a worker is on a site or fireworks are in the air. */
  get busy(): boolean {
    return this.workers.length > 0 || this.sparks.length > 0;
  }

  /** How far the built town reaches from the middle of the map. */
  get townReach(): number {
    return this.reach;
  }

  /** Tell it where the town is being watched from: a bird far off is drawn larger, or it would be too small to see at all. */
  watch(eye: THREE.Vector3): void {
    this.eye.copy(eye);
  }
  private lastShow = -Infinity;
  /** scale that brings a person to HEIGHT */
  private readonly person: number;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: Assets,
    private readonly pitch: number,
    private readonly side: number,
    /** with "reduce motion" set, the town stays still: no people, no birds, no fireworks */
    private readonly still: boolean,
  ) {
    this.person = HEIGHT / assets.get('life:worker').size.y;

    // A gull from above: a body, and two wings swept back from the wrist. The wings rise toward
    // the tips, so scaling the bird in y beats them up and down. White with dark wingtips, to
    // show against pale roofs as well as against grass and sea.
    const white = [0.98, 0.98, 0.95];
    const tip = [0.1, 0.12, 0.16];
    const corners: number[] = [];
    const tints: number[] = [];
    const face = (...points: [x: number, y: number, z: number, dark?: boolean][]): void => {
      for (const [x, y, z, dark] of points) {
        corners.push(x, y, z);
        tints.push(...(dark ? tip : white));
      }
    };
    face([0, 0, 0.34], [-0.08, 0, 0.02], [0.08, 0, 0.02]);
    face([-0.08, 0, 0.02], [0, 0, -0.34], [0.08, 0, 0.02]);
    for (const side of [-1, 1]) {
      face([side * 0.05, 0, 0.16], [side * 0.32, 0.1, 0.22], [side * 0.05, 0, -0.1]);
      face([side * 0.32, 0.1, 0.22], [side * 0.66, 0.17, -0.08, true], [side * 0.05, 0, -0.1]);
    }
    const wings = new THREE.BufferGeometry();
    wings.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    wings.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
    wings.computeVertexNormals();
    this.birds = new InstancePool(scene, wings, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), 16, false, 'life:birds');
    this.fire = new InstancePool(scene, new THREE.OctahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false }), 128, false, 'life:fireworks');
  }

  private pool(key: string): InstancePool {
    let p = this.pools.get(key);
    if (!p) {
      const model = this.assets.get(key);
      // people are left out once the nearest of them is too far off to be more than a speck
      p = new InstancePool(this.scene, model.geometry, model.material, 32, false, key, { cell: 0, low: null });
      this.pools.set(key, p);
    }
    return p;
  }

  /** A block was built on: as the town grows, more people are about. */
  addBlock(bx: number, bz: number): void {
    if (this.still) return;
    this.blocks.push([bx, bz]);
    this.reach = Math.max(this.reach, (Math.max(Math.abs(bx), Math.abs(bz)) + 0.5) * this.pitch);
    const n = this.blocks.length;
    // about two people to three blocks, never a crowd
    const want = Math.min(70, Math.ceil(n * 0.66));
    while (this.walkers.length < want) {
      const i = this.walkers.length;
      const file = Math.floor(chance(i, 1) * WALKERS.length);
      this.walkers.push({
        // someone's block is fixed the day they arrive, so nobody jumps across town when it grows
        block: Math.floor(chance(i, 2) * n),
        file,
        ids: [this.pool(`walk:${WALKERS[file]}:0`).add(-1, 0, -10, 0, 0, 0, 0, 0), this.pool(`walk:${WALKERS[file]}:1`).add(-1, 0, -10, 0, 0, 0, 0, 0)],
        start: chance(i, 3) * 100,
        turn: chance(i, 4) < 0.5 ? 1 : -1,
        pace: 0.38 + chance(i, 5) * 0.2,
      });
    }
    // birds come with the first block: two skeins circling the town, one each way
    if (n === 1) {
      // gulls: white, so they show against roofs and grass, low enough to be seen from where the town is usually watched
      for (const [radius, height, speed, count] of [[1, 9, 0.16, 7], [1.5, 13, -0.11, 7], [0.55, 7.5, 0.21, 5]] as const) {
        this.flocks.push({ radius, height, speed, phase: this.flocks.length * 2.1, ids: Array.from({ length: count }, () => this.birds.add(-1, 0, -10, 0, 0, 0, 0, 0)) });
      }
    }
  }

  /** Something was built or raised on the lot whose middle is here: a worker stands by it for a moment. */
  site(x: number, z: number): void {
    if (this.still || this.workers.length >= 24) return;
    // not two workers on one lot
    if (this.workers.some((w) => Math.abs(w.x - x) < 1.4 && Math.abs(w.z - z) < 1.4)) return;
    const wx = x + 0.6;
    const wz = z + 0.62;
    const rot = Math.atan2(x - wx, z - wz); // facing the building
    this.workers.push({ id: this.pool('life:worker').add(-1, wx, 0.03, wz, rot, 0, 0, 0), x: wx, z: wz, rot, t: 0 });
  }

  /** A release: fireworks over this place. */
  celebrate(x: number, z: number): void {
    // a project that tags every few commits would otherwise never stop: one display at a time
    if (this.still || this.clock - this.lastShow < 1.6) return;
    this.lastShow = this.clock;
    for (let shell = 0; shell < 3; shell++) {
      const k = this.shells++;
      const ox = x + (chance(k, 11) - 0.5) * 7;
      const oz = z + (chance(k, 12) - 0.5) * 7;
      const oy = 7 + chance(k, 13) * 3;
      this.color.set(SPARK_COLORS[k % SPARK_COLORS.length]);
      for (let i = 0; i < 34 && this.sparks.length < 240; i++) {
        // evenly over a sphere, then a little ragged
        const up = 1 - (2 * (i + 0.5)) / 34;
        const round = i * 2.399963;
        const flat = Math.sqrt(1 - up * up);
        const speed = 4.2 + chance(k * 64 + i, 14) * 1.6;
        this.sparks.push({
          id: this.fire.add(-1, ox, oy, oz, 0, 0, 0, 0, this.color),
          x: ox, y: oy, z: oz,
          vx: Math.cos(round) * flat * speed, vy: up * speed + 1.5, vz: Math.sin(round) * flat * speed,
          t: -shell * 0.28, // the shells go off one after another
          life: 1.25 + chance(k * 64 + i, 15) * 0.4,
        });
      }
    }
  }

  /** The town was emptied to be drawn afresh. */
  reset(): void {
    for (const pool of this.pools.values()) pool.clear();
    this.birds.clear();
    this.fire.clear();
    this.blocks.length = 0;
    this.walkers.length = 0;
    this.workers.length = 0;
    this.sparks.length = 0;
    this.flocks.length = 0;
    this.reach = 0;
  }

  update(dt: number): void {
    if (this.still) return;
    this.clock += dt;
    const t = this.clock;
    const s = this.person;

    for (const w of this.walkers) {
      const [bx, bz] = this.blocks[w.block];
      const along = w.start + t * w.pace;
      const [x, z, heading] = stroll(bx * this.pitch, bz * this.pitch, this.side, 0.09, along, w.turn);
      // two poses, swapped twice a stride: the one not shown is shrunk to nothing
      const step = Math.floor(along * 5.2) % 2;
      const name = WALKERS[w.file];
      this.pool(`walk:${name}:${step}`).move(w.ids[step], x, 0.02, z, heading, s, s, s);
      this.pool(`walk:${name}:${1 - step}`).move(w.ids[1 - step], x, -10, z, heading, 0, 0, 0);
    }

    for (let i = this.workers.length - 1; i >= 0; i--) {
      const w = this.workers[i];
      w.t += dt;
      const pool = this.pool('life:worker');
      if (w.t >= 2.4) {
        pool.release(w.id);
        this.workers.splice(i, 1);
        continue;
      }
      // steps out, stands, steps away
      const k = Math.min(1, w.t / 0.2, (2.4 - w.t) / 0.25) * s;
      pool.move(w.id, w.x, 0.03, w.z, w.rot, k, k, k);
    }

    this.circle += (Math.max(12, this.reach * 0.75) - this.circle) * Math.min(1, dt * 0.4);
    this.spread = THREE.MathUtils.clamp(this.eye.length() * 0.026, 1, 7) ;
    for (const f of this.flocks) {
      const radius = f.radius * this.circle;
      const a = f.phase + t * f.speed;
      const dir = Math.sign(f.speed);
      f.ids.forEach((id, i) => {
        // a skein: each bird a little behind and to one side of the one ahead
        const rank = Math.ceil(i / 2);
        const wing = i % 2 === 0 ? 1 : -1;
        // spaced by the size they are drawn at, so a skein seen from far off does not close up into a blot
        const gap = Math.max(1, this.spread);
        const at = a - dir * rank * ((1.3 * gap) / radius);
        const r = radius + wing * rank * 0.8 * gap;
        // a few beats, then a glide
        const beat = Math.sin(t * 6 + i * 1.3);
        const flap = Math.sin(t * 0.5 + i) > 0.2 ? 0.55 + beat * 0.2 : beat;
        const x = Math.cos(at) * r;
        const y = f.height + Math.sin(t * 0.6 + i) * 0.3;
        const z = Math.sin(at) * r;
        // about the same size on screen from anywhere, between a gull's size and a size that still looks like a bird
        const big = THREE.MathUtils.clamp(Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z) * 0.026, 1, 7);
        this.birds.move(id, x, y, z, Math.atan2(-Math.sin(at) * dir, Math.cos(at) * dir), big, flap * big * 0.9, big);
      });
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.t += dt;
      if (p.t < 0) continue;
      if (p.t >= p.life) {
        this.fire.release(p.id);
        this.sparks.splice(i, 1);
        continue;
      }
      // out fast, slowing in the air, sinking, and burning down to nothing
      const drag = Math.exp(-p.t * 1.9);
      p.x += p.vx * drag * dt;
      p.y += (p.vy * drag - 2.6 * p.t) * dt;
      p.z += p.vz * drag * dt;
      const size = 0.24 * (1 - p.t / p.life);
      this.fire.move(p.id, p.x, p.y, p.z, 0, size, size, size);
    }

    for (const pool of this.pools.values()) pool.flush();
    this.birds.flush();
    this.fire.flush();
  }
}
