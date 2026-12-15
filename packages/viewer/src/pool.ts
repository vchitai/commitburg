import * as THREE from 'three';

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const m = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const scl = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(0xffffff);

/** A copy is known by one number: its region times this, plus its slot in the region. */
const SLOTS = 4_194_304;

export interface Detail {
  /**
   * Side of the square regions the copies are grouped by, in world units. Each region is
   * drawn on its own, so one that is off screen costs nothing and one far from the camera
   * can be drawn more cheaply. 0 keeps all copies together in one draw: for things that move
   * about, and for a town small enough that a draw per region would cost more than it saved.
   */
  cell: number;
  /**
   * What a region far from the camera is drawn with: a cheaper geometry, `null` to draw
   * nothing there (lamp posts a pixel wide), or leave it out to draw the model at any distance.
   * Copies kept together change over together, once the nearest of them is far enough.
   */
  low?: THREE.BufferGeometry | null;
}

/** The copies of one region: a mesh for the model, and one for its stand-in sharing the same transforms. */
class Region {
  mesh!: THREE.InstancedMesh;
  low: THREE.InstancedMesh | null = null;
  /** slot -> id of whatever owns the copy (a file index), -1 when free or ownerless */
  owner: Int32Array;
  free: number[] = [];
  high = 0;
  dirty = false;
  far = false;

  constructor(readonly index: number, readonly x: number, readonly z: number, public capacity: number) {
    this.owner = new Int32Array(capacity).fill(-1);
  }
}

/**
 * Many copies of one mesh, a draw call a region. Slots are handed out and taken back;
 * a freed copy is scaled to zero and its slot reused. When a region is full, its capacity doubles.
 * Geometry is expected to sit on y = 0 with its origin at the centre of its base.
 */
export class InstancePool {
  private readonly regions: Region[] = [];
  private readonly byCell = new Map<string, Region>();
  private readonly cell: number;
  private readonly lowGeometry: THREE.BufferGeometry | null | undefined;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly geometry: THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly capacity = 64,
    private readonly shadows = true,
    /** what the copies are, for anyone inspecting the scene */
    private readonly label = '',
    detail: Detail = { cell: 0 },
  ) {
    this.cell = detail.cell;
    this.lowGeometry = detail.low;
  }

  private make(geometry: THREE.BufferGeometry, capacity: number, region: Region, name: string): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, WHITE); // allocates the per-instance colour buffer
    mesh.count = 0;
    mesh.castShadow = this.shadows;
    mesh.receiveShadow = true;
    mesh.userData.region = region;
    mesh.name = name;
    return mesh;
  }

  /** Give a region its meshes, at its present capacity, carrying over what the old ones held. */
  private build(region: Region): void {
    const old = region.mesh as THREE.InstancedMesh | undefined;
    const mesh = this.make(this.geometry, region.capacity, region, this.label);
    if (old) {
      mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      mesh.instanceColor!.array.set(old.instanceColor!.array);
      mesh.count = old.count;
      this.scene.remove(old);
      old.dispose();
      if (region.low) {
        this.scene.remove(region.low);
        region.low.dispose();
      }
    }
    region.mesh = mesh;
    region.low = null;
    if (this.lowGeometry) {
      // the stand-in is placed and coloured by the very same buffers: nothing to keep in step but the count
      const low = this.make(this.lowGeometry, region.capacity, region, `${this.label} (far)`);
      low.instanceMatrix = mesh.instanceMatrix;
      low.instanceColor = mesh.instanceColor;
      low.count = mesh.count;
      region.low = low;
      this.scene.add(low);
    }
    this.scene.add(mesh);
    this.show(region);
  }

  private show(region: Region): void {
    region.mesh.visible = !region.far;
    if (region.low) region.low.visible = region.far;
  }

  private regionAt(x: number, z: number): Region {
    const cx = this.cell > 0 ? Math.floor(x / this.cell) : 0;
    const cz = this.cell > 0 ? Math.floor(z / this.cell) : 0;
    const key = `${cx},${cz}`;
    let region = this.byCell.get(key);
    if (!region) {
      region = new Region(this.regions.length, (cx + 0.5) * this.cell, (cz + 0.5) * this.cell, this.capacity);
      this.regions.push(region);
      this.byCell.set(key, region);
      this.build(region);
    }
    return region;
  }

  private grow(region: Region): void {
    const owner = new Int32Array(region.capacity * 2).fill(-1);
    owner.set(region.owner);
    region.owner = owner;
    region.capacity *= 2;
    this.build(region);
  }

  /** Place a copy with its base centre at x, y, z. */
  add(owner: number, x: number, y: number, z: number, rotY = 0, sx = 1, sy = 1, sz = 1, color: THREE.Color = WHITE): number {
    const region = this.regionAt(x, z);
    let slot = region.free.pop();
    if (slot === undefined) {
      if (region.high === region.capacity) this.grow(region);
      slot = region.high++;
      region.mesh.count = region.high;
      if (region.low) region.low.count = region.high;
    }
    region.owner[slot] = owner;
    const id = region.index * SLOTS + slot;
    this.move(id, x, y, z, rotY, sx, sy, sz);
    region.mesh.setColorAt(slot, color);
    region.mesh.instanceColor!.needsUpdate = true;
    return id;
  }

  /** Move a copy. It stays in the region it was added to, so only things kept in one region should travel far. */
  move(id: number, x: number, y: number, z: number, rotY = 0, sx = 1, sy = 1, sz = 1): void {
    const region = this.regions[Math.floor(id / SLOTS)];
    m.compose(pos.set(x, y, z), quat.setFromAxisAngle(UP, rotY), scl.set(sx, sy, sz));
    region.mesh.setMatrixAt(id % SLOTS, m);
    region.dirty = true;
  }

  release(id: number): void {
    const region = this.regions[Math.floor(id / SLOTS)];
    const slot = id % SLOTS;
    region.owner[slot] = -1;
    region.mesh.setMatrixAt(slot, ZERO);
    region.free.push(slot);
    region.dirty = true;
  }

  clear(): void {
    for (const region of this.regions) {
      for (let i = 0; i < region.high; i++) region.mesh.setMatrixAt(i, ZERO);
      region.owner.fill(-1);
      region.free.length = 0;
      region.high = 0;
      region.mesh.count = 0;
      if (region.low) region.low.count = 0;
      region.dirty = true;
    }
  }

  /**
   * Call once per frame. Bounds must follow the copies or culling and picking go wrong.
   * True when something that casts a shadow changed.
   */
  flush(): boolean {
    let changed = false;
    for (const region of this.regions) {
      if (!region.dirty) continue;
      region.dirty = false;
      changed = true;
      region.mesh.instanceMatrix.needsUpdate = true;
      region.mesh.computeBoundingSphere();
      if (region.low) region.low.boundingSphere = region.mesh.boundingSphere;
    }
    return changed && this.shadows;
  }

  /**
   * Draw the regions further than `far` from the eye with their stand-in, or not at all.
   * True when a region that casts a shadow changed over.
   */
  focus(eye: THREE.Vector3, far: number): boolean {
    if (this.lowGeometry === undefined) return false;
    let changed = false;
    for (const region of this.regions) {
      // a little slack either way, so a region on the line does not flicker as the camera drifts
      const limit = region.far ? far * 0.94 : far * 1.06;
      let away: number;
      if (this.cell > 0) away = Math.hypot(eye.x - region.x, eye.y, eye.z - region.z);
      else {
        // copies kept together have no place of their own: they are as far off as the nearest of them
        const bounds = region.mesh.boundingSphere;
        if (region.high === 0 || !bounds) continue;
        away = eye.distanceTo(bounds.center) - bounds.radius;
      }
      const isFar = away > limit;
      if (isFar === region.far) continue;
      region.far = isFar;
      this.show(region);
      changed = true;
    }
    return changed && this.shadows;
  }

  /** What a ray can hit right now. */
  pickable(out: THREE.Object3D[]): void {
    for (const region of this.regions) {
      if (region.high === 0) continue;
      if (region.mesh.visible) out.push(region.mesh);
      else if (region.low?.visible) out.push(region.low);
    }
  }

  /** Who owns the copy a ray hit, or -1. */
  static ownerOf(hit: THREE.Intersection): number {
    const region = hit.object.userData.region as Region | undefined;
    return region && hit.instanceId !== undefined ? region.owner[hit.instanceId] : -1;
  }

  /** How many triangles the pool asks the graphics card for as it stands, and in how many draws. For checks. */
  load(): { triangles: number; draws: number } {
    let triangles = 0;
    let draws = 0;
    const count = (mesh: THREE.InstancedMesh): void => {
      const g = mesh.geometry;
      triangles += (mesh.count * (g.index ? g.index.count : g.getAttribute('position').count)) / 3;
      draws++;
    };
    for (const region of this.regions) {
      if (region.high === 0) continue;
      if (region.mesh.visible) count(region.mesh);
      else if (region.low?.visible) count(region.low);
    }
    return { triangles, draws };
  }
}

/** A unit box standing on y = 0, for lot tiles and block pads. */
export function baseBox(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
}

const va = new THREE.Vector3();
const vb = new THREE.Vector3();
const vc = new THREE.Vector3();

/**
 * A stand-in for a model seen from far off: a box as large as the model, each side in the
 * colour most of that side of the model has, the top in the colour of its roof.
 *
 * It is drawn with the model's own material, so it takes its colours the same way: every
 * corner of a face carries the palette coordinate and the repaint factor of the triangle
 * that stands for that face. Ten triangles, where a house has a thousand.
 */
export function standIn(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const tint = geometry.getAttribute('tint') as THREE.BufferAttribute | undefined;
  const index = geometry.index;
  const corner = (t: number, k: number): number => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const triangles = (index ? index.count : position.count) / 3;

  // by direction faced, how much surface each colour covers: [area, u, v, tint]
  type Share = [area: number, u: number, v: number, tint: number];
  const faces: Map<string, Share>[] = [new Map(), new Map(), new Map(), new Map(), new Map()]; // top, +x, -x, +z, -z
  const all = new Map<string, Share>();
  for (let t = 0; t < triangles; t++) {
    const [i, j, k] = [corner(t, 0), corner(t, 1), corner(t, 2)];
    va.fromBufferAttribute(position, i);
    vb.fromBufferAttribute(position, j).sub(va);
    vc.fromBufferAttribute(position, k).sub(va);
    vb.cross(vc);
    const area = vb.length() / 2;
    if (area === 0) continue;
    vb.normalize();
    const u = (uv.getX(i) + uv.getX(j) + uv.getX(k)) / 3;
    const v = (uv.getY(i) + uv.getY(j) + uv.getY(k)) / 3;
    const f = tint ? tint.getX(i) : 0;
    const key = `${Math.round(u * 512)},${Math.round(v * 512)},${f > 0 ? 1 : 0}`;
    const side = vb.y > 0.35 ? 0 : vb.y < -0.35 ? -1 : Math.abs(vb.x) >= Math.abs(vb.z) ? (vb.x > 0 ? 1 : 2) : vb.z > 0 ? 3 : 4;
    for (const map of side < 0 ? [all] : [faces[side], all]) {
      const share = map.get(key);
      if (share) share[0] += area;
      else map.set(key, [area, u, v, f]);
    }
  }
  const most = (map: Map<string, Share>): Share | undefined => {
    let best: Share | undefined;
    for (const share of map.values()) if (!best || share[0] > best[0]) best = share;
    return best;
  };
  const overall = most(all) ?? [0, 0, 0, 0];
  // a side the model has nothing on (a roof piece seen from below) takes the colour of the sides it has
  const sides = new Map<string, Share>();
  for (const map of faces.slice(1)) for (const [key, share] of map) sides.set(key, [share[0] + (sides.get(key)?.[0] ?? 0), share[1], share[2], share[3]]);
  const anySide = most(sides) ?? overall;

  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  const T: number[] = [];
  const quad = (c: number[][], n: number[], share: Share): void => {
    for (const q of [0, 1, 2, 0, 2, 3]) {
      P.push(...c[q]);
      N.push(...n);
      U.push(share[1], share[2]);
      T.push(share[3]);
    }
  };
  const [x0, y0, z0, x1, y1, z1] = [min.x, min.y, min.z, max.x, max.y, max.z];
  quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], most(faces[0]) ?? anySide);
  quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], most(faces[1]) ?? anySide);
  quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], most(faces[2]) ?? anySide);
  quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], most(faces[3]) ?? anySide);
  quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], most(faces[4]) ?? anySide);

  const low = new THREE.BufferGeometry();
  low.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  low.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  low.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  low.setAttribute('tint', new THREE.Float32BufferAttribute(T, 1));
  low.computeBoundingBox();
  low.computeBoundingSphere();
  return low;
}
