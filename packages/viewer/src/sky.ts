import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * The sky over the town: a sun low on the side the light comes from, a blue that deepens overhead, and clouds drifting on the wind
 * with their shadows sliding over roofs, streets and sea.
 *
 * The shadows of the clouds are not drawn by the sun's shadow map. A shadow map would have to
 * be drawn again every frame as the clouds move, which for a large town is most of the cost of
 * a frame. Instead every surface darkens itself where a cloud is overhead: it looks up its own
 * place on the ground in a small picture of where the clouds are. The clouds in the sky are
 * placed from the same picture, up the sunbeam from their shadows, so the two always agree.
 */

/** side of the square patch of sky that repeats, in world units */
const TILE = 150;
/** how fast the clouds travel, in world units a second, and which way */
const WIND = new THREE.Vector2(1.5, 0.55);
/** how much light a cloud takes from what lies under it */
const SHADE = 0.4;
/**
 * How high the sun is drawn, as a slope. Lower than the light really comes from: the eye here
 * cannot look up, so a sun drawn where the light comes from would never be in the picture.
 * It is drawn on the same side of the sky, so shadows still fall away from it.
 */
const DRAWN_SUN = Math.tan(THREE.MathUtils.degToRad(13));
const MAP = 256;

/** The clouds of one patch: where each is, in shares of the patch, and how wide. Fixed, so every visit sees the same sky. */
const CLOUDS: [x: number, z: number, size: number][] = [
  [0.12, 0.2, 0.11], [0.55, 0.1, 0.08], [0.82, 0.38, 0.12], [0.3, 0.55, 0.085], [0.62, 0.68, 0.105], [0.08, 0.84, 0.07], [0.9, 0.88, 0.085], [0.45, 0.33, 0.065], [0.75, 0.05, 0.07],
];

const uniforms = {
  uCloudMap: { value: null as THREE.Texture | null },
  /** how far the wind has carried the sky, in patches */
  uCloudShift: { value: new THREE.Vector2() },
  uCloudScale: { value: 1 / TILE },
  uCloudShade: { value: SHADE },
};

/** A picture of where the clouds of one patch are: white where one is overhead. It repeats in both directions. */
function cloudMap(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = MAP;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, MAP, MAP);
  for (const [x, z, size] of CLOUDS) {
    // drawn nine times over, so a cloud on the edge of the patch comes in again at the other side
    for (const ox of [-1, 0, 1]) {
      for (const oz of [-1, 0, 1]) {
        const px = (x + ox) * MAP;
        const pz = (z + oz) * MAP;
        // an oval as long and as wide as the cloud, soft at the rim: squashed from a round blot
        const r = size * MAP;
        g.save();
        g.translate(px, pz);
        g.scale(0.85, 0.55);
        const blob = g.createRadialGradient(0, 0, r * 0.45, 0, 0, r);
        blob.addColorStop(0, 'rgba(255,255,255,1)');
        blob.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = blob;
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Add to a shader, as it is compiled, the darkening under a cloud. For materials that already rewrite their shader. */
export function shadeUnderClouds(shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', 'varying vec2 vCloud;\n#include <common>')
    .replace('#include <project_vertex>', `#include <project_vertex>
  vec4 onGround = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    onGround = instanceMatrix * onGround;
  #endif
  vCloud = ( modelMatrix * onGround ).xz;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', 'uniform sampler2D uCloudMap;\nuniform vec2 uCloudShift;\nuniform float uCloudScale;\nuniform float uCloudShade;\nvarying vec2 vCloud;\n#include <common>')
    .replace('#include <opaque_fragment>', 'outgoingLight *= 1.0 - uCloudShade * texture2D( uCloudMap, vCloud * uCloudScale - uCloudShift ).r;\n#include <opaque_fragment>');
}

/** Make a plain lit material darken under the clouds. */
export function underClouds<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = shadeUnderClouds;
  material.customProgramCacheKey = () => 'under-clouds';
  return material;
}

/** A cloud: a few rough lumps run together, flat underneath. */
function cloudShape(): THREE.BufferGeometry {
  const lumps: [x: number, y: number, z: number, r: number][] = [[0, 0.1, 0, 1], [1.05, 0, 0.15, 0.72], [-1.0, -0.02, -0.1, 0.78], [0.35, 0.18, -0.55, 0.62], [-0.3, 0.05, 0.6, 0.58]];
  const parts = lumps.map(([x, y, z, r]) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.scale(1, 0.62, 1);
    g.translate(x, y + r * 0.3, z);
    return g;
  });
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** The sun as seen in the sky: a pale disc with a soft edge. */
function sunDisc(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const glow = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255,252,235,1)');
  glow.addColorStop(0.2, 'rgba(255,250,225,1)');
  glow.addColorStop(0.28, 'rgba(255,244,205,0.5)');
  glow.addColorStop(1, 'rgba(255,240,200,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const at = new THREE.Vector3();
const size = new THREE.Vector3();
const toSun = new THREE.Vector3();
const drawn = new THREE.Vector3();

export class Sky {
  private readonly clouds: THREE.InstancedMesh;
  private readonly dome: THREE.Mesh;
  private readonly disc: THREE.Sprite;
  private readonly reach: number;
  private drifted = 0;

  /**
   * `horizon` is the colour the far distance fades to; `height` how high the clouds ride;
   * `span` how far from the middle the land reaches, so the clouds cover all of it.
   */
  constructor(scene: THREE.Scene, private readonly sun: THREE.DirectionalLight, horizon: THREE.ColorRepresentation, private readonly height: number, span: number, private readonly still: boolean) {
    uniforms.uCloudMap.value ??= cloudMap();

    // patches of sky each way from the middle, enough to cover the land and the sea around it
    this.reach = Math.max(1, Math.ceil((span + TILE * 0.6) / TILE));
    const patches = (this.reach * 2) ** 2;
    this.clouds = new THREE.InstancedMesh(cloudShape(), new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#93a3b5', flatShading: true }), patches * CLOUDS.length);
    this.clouds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.clouds.frustumCulled = false; // they are all over the sky; their bounds would have to follow them every frame
    scene.add(this.clouds);

    // the sky itself: the horizon's colour low down, a deeper blue overhead
    const sphere = new THREE.SphereGeometry(1, 24, 12);
    const low = new THREE.Color(horizon);
    const high = new THREE.Color('#5aa5ea');
    const tint = new THREE.Color();
    const colors: number[] = [];
    const p = sphere.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      tint.copy(low).lerp(high, THREE.MathUtils.smoothstep(p.getY(i), 0.02, 0.75));
      colors.push(tint.r, tint.g, tint.b);
    }
    sphere.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.dome = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false }));
    this.dome.renderOrder = -2;
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    this.disc = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunDisc(), fog: false, depthWrite: false, transparent: true, toneMapped: false }));
    this.disc.renderOrder = -1;
    scene.add(this.disc);
    this.update(0, new THREE.Vector3(), 2000, 0);
  }

  /**
   * Let `dt` seconds of wind pass, and keep the sky where the eye is. `far` is how far the
   * eye can see, `town` how far the built town reaches from the middle of the map.
   */
  update(dt: number, eye: THREE.Vector3, far: number, town: number): void {
    if (!this.still) this.drifted += dt;
    const dx = WIND.x * this.drifted;
    const dz = WIND.y * this.drifted;
    uniforms.uCloudShift.value.set(dx / TILE, dz / TILE);

    // a cloud rides up the sunbeam from where its shadow falls
    toSun.copy(this.sun.position).sub(this.sun.target.position).normalize();
    const lift = this.height / Math.max(0.2, toSun.y);
    const span = this.reach * 2 * TILE;
    let n = 0;
    for (let px = -this.reach; px < this.reach; px++) {
      for (let pz = -this.reach; pz < this.reach; pz++) {
        CLOUDS.forEach(([cx, cz, w], i) => {
          // where its shadow is, carried by the wind and brought back in at the far side of the whole sky
          const sx = ((((cx + px) * TILE + dx + span / 2) % span) + span) % span - span / 2;
          const sz = ((((cz + pz) * TILE + dz + span / 2) % span) + span) % span - span / 2;
          // the shape is about 3.6 long and 2.2 wide: sized so it covers what its shadow covers
          const long = (w * TILE * 0.85) / 1.8;
          const wide = (w * TILE * 0.55) / 1.1;
          at.set(sx + toSun.x * lift, this.height + (i % 3) * 1.5, sz + toSun.z * lift);
          // Seen from above, a cloud that would come between the eye and the town thins to
          // nothing: the town is what is being looked at. Its shadow still crosses.
          let shown = 1;
          if (town > 0 && eye.y > at.y + 1) {
            const t = eye.y / (eye.y - at.y);
            const gx = eye.x + (at.x - eye.x) * t;
            const gz = eye.z + (at.z - eye.z) * t;
            const clear = Math.max(Math.abs(gx), Math.abs(gz)) - town - long * 1.8 * t;
            shown = THREE.MathUtils.smoothstep(clear, 0, 10 * t);
          }
          m.compose(at, q.identity(), size.set(long, Math.min(long, wide) * 0.75, wide).multiplyScalar(shown));
          this.clouds.setMatrixAt(n++, m);
        });
      }
    }
    this.clouds.instanceMatrix.needsUpdate = true;

    // the dome and the sun are as far off as the eye can see, wherever it goes
    this.dome.position.copy(eye);
    this.dome.scale.setScalar(far * 0.92);
    drawn.set(toSun.x, Math.min(toSun.y, Math.hypot(toSun.x, toSun.z) * DRAWN_SUN), toSun.z).normalize();
    this.disc.position.copy(eye).addScaledVector(drawn, far * 0.85);
    this.disc.scale.setScalar(far * 0.26);
  }
}
