import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { standIn } from './pool.ts';
import { shadeUnderClouds } from './sky.ts';

/** A rectangle of the 512 px palette image, in pixels. */
type Rect = [x0: number, y0: number, x1: number, y1: number];

/**
 * Kenney packs colour every model from one shared palette image. Which cells hold the
 * surfaces we repaint was measured per pack; see docs in the spec ("Cách tô màu").
 */
const TINT: Record<string, Rect[]> = {
  suburbanRoof: [[0, 128, 64, 256]],
  modularWall: [[448, 384, 512, 512]],
  // roofs also repaint their parapet and gable walls, so the language colour reads from the street
  modularRoof: [[0, 384, 64, 512], [384, 384, 448, 512], [448, 384, 512, 512]],
};

export interface ModelSpec {
  pack: string;
  file: string;
  /** uniform scale that brings the pack to City Kit scale (road tile = 1 unit) */
  scale?: number;
  /** shrink further if the footprint is wider than this */
  fit?: number;
  /** some Industrial models sit off-centre: move the footprint centre to the origin */
  recenter?: boolean;
  tint?: keyof typeof TINT | 'vehicleBody';
  /** palette image to use instead of the pack default */
  texture?: string;
  /**
   * For a figure with a skeleton: the movement to freeze it in, and how far through it (0 to 1).
   * The copies drawn are still, so walking is two such figures shown in turn.
   */
  pose?: { clip: string; at: number };
}

export interface Model {
  geometry: THREE.BufferGeometry;
  /** a box in the model's colours, for when it is too far away to tell the difference */
  low: THREE.BufferGeometry;
  material: THREE.Material;
  size: THREE.Vector3;
}

interface Palette {
  material: THREE.Material;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
}

const srgbToLinear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/**
 * Lambert material that can repaint part of a model per instance.
 * Where the `tint` attribute is set, the palette colour is replaced by the instance
 * colour while the palette's own light-to-dark shading is kept. Elsewhere the texture
 * shows untouched. This gives the result of repainting a palette cell, without a
 * texture copy and a draw call per colour.
 */
function tintMaterial(map: THREE.Texture): THREE.Material {
  const mat = new THREE.MeshLambertMaterial({ map });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'attribute float tint;\nvarying float vTint;\n#include <common>')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tint;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', 'varying float vTint;\n#include <common>')
      .replace('#include <color_fragment>', `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  if ( vTint > 0.0001 ) {
    float shade = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) * vTint;
    diffuseColor.rgb = vColor.rgb * min( shade, 1.5 );
  }
#endif`);
    shadeUnderClouds(shader);
  };
  mat.customProgramCacheKey = () => 'commitburg-tint-under-clouds';
  return mat;
}

export class Assets {
  private readonly gltf = new GLTFLoader();
  private readonly textures = new THREE.TextureLoader();
  private readonly palettes = new Map<string, Promise<Palette>>();
  private readonly models = new Map<string, Model>();

  constructor(private readonly base = './models') {}

  get(key: string): Model {
    const model = this.models.get(key);
    if (!model) throw new Error(`Model "${key}" was not loaded.`);
    return model;
  }

  async load(specs: Record<string, ModelSpec>): Promise<void> {
    await Promise.all(Object.entries(specs).map(async ([key, spec]) => {
      this.models.set(key, await this.loadOne(spec));
    }));
  }

  private palette(pack: string, file: string): Promise<Palette> {
    const url = `${this.base}/${pack}/Textures/${file}`;
    let p = this.palettes.get(url);
    if (!p) {
      p = this.textures.loadAsync(url).then((tex) => {
        tex.flipY = false; // glTF convention
        tex.colorSpace = THREE.SRGBColorSpace;
        // flat palette cells: no filtering, or neighbouring colours bleed along edges
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        const img = tex.image as HTMLImageElement;
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0);
        return {
          material: tintMaterial(tex),
          pixels: ctx.getImageData(0, 0, img.width, img.height).data,
          width: img.width,
          height: img.height,
        };
      });
      this.palettes.set(url, p);
    }
    return p;
  }

  private async loadOne(spec: ModelSpec): Promise<Model> {
    const [gltf, palette] = await Promise.all([
      this.gltf.loadAsync(`${this.base}/${spec.pack}/${spec.file}.glb`),
      this.palette(spec.pack, spec.texture ?? 'colormap.png'),
    ]);

    if (spec.pose) {
      const clip = gltf.animations.find((a) => a.name === spec.pose!.clip);
      if (clip) {
        const mixer = new THREE.AnimationMixer(gltf.scene);
        mixer.clipAction(clip).play();
        mixer.setTime(spec.pose.at * clip.duration);
      }
    }
    // Flatten the model: one geometry, node transforms baked in (car wheels are child nodes).
    gltf.scene.updateMatrixWorld(true);
    const moved = new THREE.Vector3();
    const parts: THREE.BufferGeometry[] = [];
    gltf.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Parts not painted from the palette cannot be drawn with it: the water of a fountain is
      // one flat translucent colour. They are left out; whoever places the model adds them back.
      if (!(mesh.material as THREE.MeshStandardMaterial).map) return;
      const src = mesh.geometry;
      const g = new THREE.BufferGeometry();
      const position = src.getAttribute('position').clone();
      const skinned = mesh as unknown as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh) {
        // where the bones have carried each corner at this moment
        skinned.skeleton.update();
        for (let i = 0; i < position.count; i++) {
          skinned.getVertexPosition(i, moved);
          position.setXYZ(i, moved.x, moved.y, moved.z);
        }
      }
      g.setAttribute('position', position);
      g.setAttribute('normal', src.getAttribute('normal').clone());
      g.setAttribute('uv', src.getAttribute('uv').clone());
      if (src.index) g.setIndex(src.index.clone());
      g.applyMatrix4(mesh.matrixWorld);
      const flat = g.toNonIndexed();
      if (skinned.isSkinnedMesh) flat.computeVertexNormals(); // the old normals belong to the pose it was modelled in
      parts.push(flat);
    });
    const geometry = mergeGeometries(parts);
    if (!geometry) throw new Error(`${spec.pack}/${spec.file} has no mesh.`);

    let scale = spec.scale ?? 1;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    if (spec.recenter) {
      geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      geometry.computeBoundingBox();
    }
    const footprint = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * scale;
    if (spec.fit && footprint > spec.fit) scale *= spec.fit / footprint;
    geometry.scale(scale, scale, scale);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    this.paint(geometry, palette, spec.tint);
    return { geometry, low: standIn(geometry), material: palette.material, size: geometry.boundingBox!.getSize(new THREE.Vector3()) };
  }

  /** Mark the triangles to repaint and store, per vertex, the factor that keeps their average brightness. */
  private paint(geometry: THREE.BufferGeometry, palette: Palette, tint: ModelSpec['tint']): void {
    const uv = geometry.getAttribute('uv');
    const position = geometry.getAttribute('position');
    const triangles = position.count / 3;
    const mask = new Float32Array(position.count);
    if (!tint) {
      geometry.setAttribute('tint', new THREE.BufferAttribute(mask, 1));
      return;
    }

    const texel = (t: number): [number, number, number, number, number] => {
      const u = (uv.getX(t * 3) + uv.getX(t * 3 + 1) + uv.getX(t * 3 + 2)) / 3;
      const v = (uv.getY(t * 3) + uv.getY(t * 3 + 1) + uv.getY(t * 3 + 2)) / 3;
      const px = Math.min(palette.width - 1, Math.max(0, Math.floor(u * palette.width)));
      const py = Math.min(palette.height - 1, Math.max(0, Math.floor(v * palette.height)));
      const i = (py * palette.width + px) * 4;
      return [px, py, palette.pixels[i], palette.pixels[i + 1], palette.pixels[i + 2]];
    };
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const area = (t: number): number => {
      a.fromBufferAttribute(position, t * 3);
      b.fromBufferAttribute(position, t * 3 + 1).sub(a);
      c.fromBufferAttribute(position, t * 3 + 2).sub(a);
      return b.cross(c).length() / 2;
    };
    const saturation = (r: number, g: number, bl: number): number => {
      const max = Math.max(r, g, bl);
      return max === 0 ? 0 : (max - Math.min(r, g, bl)) / max;
    };

    let inside: (px: number, py: number, r: number, g: number, bl: number) => boolean;
    if (tint === 'vehicleBody') {
      // Each vehicle is painted from a different palette column. Find the one covering the most
      // surface with a saturated colour: that is the bodywork.
      const byColumn = new Map<number, number>();
      for (let t = 0; t < triangles; t++) {
        const [px, , r, g, bl] = texel(t);
        if (saturation(r, g, bl) > 0.3) byColumn.set(px >> 6, (byColumn.get(px >> 6) ?? 0) + area(t));
      }
      const column = [...byColumn.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? -1;
      inside = (px, _py, r, g, bl) => px >> 6 === column && saturation(r, g, bl) > 0.3;
    } else {
      const rects = TINT[tint];
      inside = (px, py) => rects.some(([x0, y0, x1, y1]) => px >= x0 && px < x1 && py >= y0 && py < y1);
    }

    let lumaSum = 0;
    let areaSum = 0;
    const hit: number[] = [];
    for (let t = 0; t < triangles; t++) {
      const [px, py, r, g, bl] = texel(t);
      if (!inside(px, py, r, g, bl)) continue;
      const w = area(t);
      lumaSum += w * (0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(bl));
      areaSum += w;
      hit.push(t);
    }
    const factor = areaSum > 0 && lumaSum > 0 ? areaSum / lumaSum : 0;
    for (const t of hit) mask[t * 3] = mask[t * 3 + 1] = mask[t * 3 + 2] = factor;
    geometry.setAttribute('tint', new THREE.BufferAttribute(mask, 1));
  }
}
