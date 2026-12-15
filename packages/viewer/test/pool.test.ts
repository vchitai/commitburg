import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { InstancePool, standIn } from '../src/pool.ts';

const material = new THREE.MeshLambertMaterial();
const model = (): THREE.BufferGeometry => new THREE.BoxGeometry(1, 2, 1, 4, 4, 4).translate(0, 1, 0).toNonIndexed();
const meshes = (scene: THREE.Scene): THREE.InstancedMesh[] => scene.children as THREE.InstancedMesh[];
const shown = (scene: THREE.Scene): string[] => meshes(scene).filter((m) => m.visible).map((m) => m.name);
const eye = (x: number, z: number): THREE.Vector3 => new THREE.Vector3(x, 10, z);

describe('InstancePool', () => {
  it('keeps everything in one draw when not told to group by region', () => {
    const scene = new THREE.Scene();
    const pool = new InstancePool(scene, model(), material, 4, true, 'car');
    pool.add(1, 0, 0, 0);
    pool.add(2, 500, 0, -900);
    expect(meshes(scene)).toHaveLength(1);
    expect(pool.load().draws).toBe(1);
    expect(pool.focus(eye(0, 0), 10)).toBe(false); // nothing to swap
    expect(meshes(scene)[0].visible).toBe(true);
  });

  it('swaps copies kept together for their stand-in once the nearest of them is far off', () => {
    const scene = new THREE.Scene();
    const pool = new InstancePool(scene, model(), material, 4, true, 'house', { cell: 0, low: standIn(model()) });
    pool.add(1, 0, 0, 0);
    pool.add(2, 40, 0, 0);
    pool.flush();
    expect(meshes(scene)).toHaveLength(2); // the model and its stand-in, one draw between them
    expect(pool.load().draws).toBe(1);

    // 100 from the nearest copy, with full models drawn to 80: all of them change over, and shadows with them
    expect(pool.focus(eye(140, 0), 80)).toBe(true);
    expect(shown(scene)).toEqual(['house (far)']);
    expect(pool.load().draws).toBe(1);
    // the far copy is still far, but the near one is not: full models again
    expect(pool.focus(eye(100, 0), 80)).toBe(true);
    expect(shown(scene)).toEqual(['house']);
    expect(pool.focus(eye(100, 0), 80)).toBe(false);
  });

  it('leaves out small things kept together once they are all far off, and draws nothing for them', () => {
    const scene = new THREE.Scene();
    const pool = new InstancePool(scene, model(), material, 4, false, 'lamp', { cell: 0, low: null });
    pool.add(1, 0, 0, 0);
    pool.flush();
    pool.focus(eye(300, 0), 80);
    expect(pool.load()).toEqual({ triangles: 0, draws: 0 });
    pool.focus(eye(10, 0), 80);
    expect(pool.load().draws).toBe(1);
  });

  it('groups copies by region, and hands back ids that stay good as regions grow', () => {
    const scene = new THREE.Scene();
    const pool = new InstancePool(scene, model(), material, 2, true, 'house', { cell: 50 });
    const a = pool.add(7, 10, 0, 10);
    const b = pool.add(8, 60, 0, 10);       // the next region over
    const more = [1, 2, 3, 4, 5].map((n) => pool.add(100 + n, 10 + n, 0, 10)); // makes the first region grow twice
    expect(pool.load().draws).toBe(2);
    expect(new Set([a, b, ...more]).size).toBe(7);

    // still the same copies after growing: moving and releasing reach the right ones
    pool.move(a, 11, 0, 11);
    pool.release(b);
    pool.flush();
    const hit = (x: number, z: number): number => {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0));
      const list: THREE.Object3D[] = [];
      pool.pickable(list);
      const hits = ray.intersectObjects(list, false);
      return hits.length ? InstancePool.ownerOf(hits[0]) : -1;
    };
    expect(hit(11, 11)).toBe(7);
    expect(hit(60, 10)).toBe(-1); // released
    expect(hit(13, 10)).toBe(103);
    // a freed slot is used again, in its own region
    const c = pool.add(9, 61, 0, 12);
    pool.flush();
    expect(c).toBe(b);
    expect(hit(61, 12)).toBe(9);
  });

  it('draws a far region with the stand-in, placed and coloured by the same buffers', () => {
    const scene = new THREE.Scene();
    const geometry = model();
    const low = standIn(geometry);
    const pool = new InstancePool(scene, geometry, material, 4, true, 'house', { cell: 50, low });
    pool.add(1, 10, 0, 10, 0, 1, 1, 1, new THREE.Color('#ff0000'));
    pool.add(2, 510, 0, 10);
    pool.flush();
    const near = pool.load();
    expect(near.draws).toBe(2);

    expect(pool.focus(eye(10, 10), 200)).toBe(true); // the second region is 500 away
    const far = pool.load();
    expect(far.draws).toBe(2);
    expect(far.triangles).toBe(near.triangles / 2 + 10);
    const shown = meshes(scene).filter((m) => m.visible);
    const standing = shown.find((m) => m.geometry === low)!;
    const full = meshes(scene).find((m) => m.geometry === geometry && !m.visible)!;
    expect(standing.instanceMatrix).toBe(full.instanceMatrix);
    expect(standing.instanceColor).toBe(full.instanceColor);
    expect(standing.count).toBe(1);

    // a ray still finds the file behind the stand-in
    const list: THREE.Object3D[] = [];
    pool.pickable(list);
    const hits = new THREE.Raycaster(new THREE.Vector3(510, 50, 10), new THREE.Vector3(0, -1, 0)).intersectObjects(list, false);
    expect(InstancePool.ownerOf(hits[0])).toBe(2);

    expect(pool.focus(eye(10, 10), 200)).toBe(false); // nothing changed since
    expect(pool.focus(eye(500, 10), 200)).toBe(true); // walk over there: the two change places
    expect(pool.load().triangles).toBe(far.triangles);
  });

  it('does not flicker when the camera sits on the line', () => {
    const scene = new THREE.Scene();
    const geometry = model();
    const pool = new InstancePool(scene, geometry, material, 4, true, 'house', { cell: 50, low: standIn(geometry) });
    pool.add(1, 25, 0, 25); // region centre 25, 25
    const at = (d: number): boolean => pool.focus(new THREE.Vector3(25 + d, 0, 25), 100);
    expect(at(103)).toBe(false); // within the slack: still near
    expect(at(107)).toBe(true);  // far
    expect(at(97)).toBe(false);  // back inside the line but within the slack: still far
    expect(at(93)).toBe(true);   // near again
  });

  it('leaves small things out of a far region altogether', () => {
    const scene = new THREE.Scene();
    const pool = new InstancePool(scene, model(), material, 4, false, 'lamp', { cell: 50, low: null });
    pool.add(-1, 10, 0, 10);
    pool.add(-1, 510, 0, 10);
    pool.focus(eye(10, 10), 200);
    expect(pool.load().draws).toBe(1);
    expect(meshes(scene)).toHaveLength(2); // no stand-in meshes were made
  });

  it('empties every region on clear and starts over', () => {
    const scene = new THREE.Scene();
    const pool = new InstancePool(scene, model(), material, 4, true, 'house', { cell: 50 });
    pool.add(1, 10, 0, 10);
    pool.add(2, 60, 0, 10);
    pool.clear();
    expect(pool.load()).toEqual({ triangles: 0, draws: 0 });
    pool.add(3, 10, 0, 10);
    expect(pool.load().draws).toBe(1);
  });
});

describe('standIn', () => {
  /** a red-walled box with a blue roof and a small green chimney, each colour its own corner of the palette */
  function house(): THREE.BufferGeometry {
    const part = (g: THREE.BufferGeometry, u: number, v: number, tint: number): THREE.BufferGeometry => {
      const flat = g.toNonIndexed();
      const n = flat.getAttribute('position').count;
      flat.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: n * 2 }, (_, i) => (i % 2 ? v : u)), 2));
      flat.setAttribute('tint', new THREE.Float32BufferAttribute(new Array(n).fill(tint), 1));
      return flat;
    };
    const walls = part(new THREE.BoxGeometry(2, 1, 2).translate(0, 0.5, 0), 0.1, 0.1, 0);
    const roof = part(new THREE.ConeGeometry(1.6, 1, 4).rotateY(Math.PI / 4).translate(0, 1.5, 0), 0.9, 0.1, 1.7);
    const chimney = part(new THREE.BoxGeometry(0.2, 0.4, 0.2).translate(0.6, 1.6, 0), 0.5, 0.9, 0);
    const merged = new THREE.BufferGeometry();
    for (const name of ['position', 'uv', 'tint']) {
      const size = name === 'position' ? 3 : name === 'uv' ? 2 : 1;
      merged.setAttribute(name, new THREE.Float32BufferAttribute([walls, roof, chimney].flatMap((g) => Array.from(g.getAttribute(name).array)), size));
    }
    return merged;
  }

  it('is a box of ten triangles as large as the model', () => {
    const g = house();
    const low = standIn(g);
    expect(low.getAttribute('position').count).toBe(30);
    g.computeBoundingBox();
    expect(low.boundingBox!.min.toArray()).toEqual(g.boundingBox!.min.toArray());
    expect(low.boundingBox!.max.toArray()).toEqual(g.boundingBox!.max.toArray());
    expect(low.getAttribute('normal').count).toBe(30);
  });

  it('takes the roof colour on top and the wall colour on the sides, repaint factor and all', () => {
    const low = standIn(house());
    const uv = low.getAttribute('uv');
    const tint = low.getAttribute('tint');
    const normal = low.getAttribute('normal');
    for (let i = 0; i < 30; i++) {
      const top = normal.getY(i) === 1;
      expect(uv.getX(i), `corner ${i}`).toBeCloseTo(top ? 0.9 : 0.1);
      expect(tint.getX(i)).toBeCloseTo(top ? 1.7 : 0);
    }
  });

  it('faces outward on every side', () => {
    const low = standIn(house());
    const p = low.getAttribute('position');
    const n = low.getAttribute('normal');
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let t = 0; t < 10; t++) {
      a.fromBufferAttribute(p, t * 3);
      b.fromBufferAttribute(p, t * 3 + 1).sub(a);
      c.fromBufferAttribute(p, t * 3 + 2).sub(a);
      const face = b.cross(c).normalize();
      expect(face.dot(new THREE.Vector3().fromBufferAttribute(n, t * 3))).toBeCloseTo(1);
    }
  });

  it('gives a side the model has nothing on the colour of its other sides', () => {
    // a roof tile: one sloping quad, nothing facing sideways
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).toNonIndexed();
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(12).fill(0.3), 2));
    const low = standIn(g);
    expect(Array.from(low.getAttribute('uv').array).every((v) => Math.abs(v - 0.3) < 1e-6)).toBe(true);
  });
});
