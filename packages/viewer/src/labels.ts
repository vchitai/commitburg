import * as THREE from 'three';

/**
 * Names written over the city: one for each district, and a pin on a file that was looked up.
 * They are ordinary page text laid over the canvas, so they stay sharp at any zoom, and each
 * is moved every frame to where its place in the city falls on the screen.
 */

export interface Box { x: number; y: number; w: number; h: number }

/**
 * Which labels to show when several would overlap: taken in the order given (most important
 * first), a label is dropped when it would touch one already kept. Returns the indices kept.
 */
export function keepApart(boxes: readonly Box[], margin = 4): number[] {
  const kept: number[] = [];
  boxes.forEach((b, i) => {
    const clash = kept.some((k) => {
      const o = boxes[k];
      return Math.abs(b.x - o.x) * 2 < b.w + o.w + margin * 2 && Math.abs(b.y - o.y) * 2 < b.h + o.h + margin * 2;
    });
    if (!clash) kept.push(i);
  });
  return kept;
}

interface Label { el: HTMLElement; at: THREE.Vector3; weight: number; w: number }

const v = new THREE.Vector3();

export class Labels {
  private readonly labels = new Map<string, Label>();

  constructor(private readonly host: HTMLElement) {}

  /** Put a label at a place in the city, or move the one already there. Heavier labels win where two would overlap. */
  set(key: string, text: string, x: number, y: number, z: number, weight: number, cls = ''): void {
    let label = this.labels.get(key);
    if (!label) {
      const el = document.createElement('div');
      el.className = `tag ${cls}`;
      this.host.append(el);
      label = { el, at: new THREE.Vector3(), weight, w: 0 };
      this.labels.set(key, label);
    }
    if (label.el.textContent !== text) {
      label.el.textContent = text; // text only: names come from the repo
      label.w = 0;
    }
    label.at.set(x, y, z);
    label.weight = weight;
  }

  /** Drop every label whose key is not in `keep` and starts with `prefix`. */
  prune(prefix: string, keep: ReadonlySet<string>): void {
    for (const [key, label] of this.labels) {
      if (!key.startsWith(prefix) || keep.has(key)) continue;
      label.el.remove();
      this.labels.delete(key);
    }
  }

  remove(key: string): void {
    this.labels.get(key)?.el.remove();
    this.labels.delete(key);
  }

  /** Move every label to where its place falls on the screen. Call once a frame. */
  update(camera: THREE.Camera, width: number, height: number): void {
    const shown: Label[] = [];
    const boxes: Box[] = [];
    const order = [...this.labels.values()].sort((a, b) => b.weight - a.weight);
    for (const label of order) {
      v.copy(label.at).project(camera);
      const x = (v.x * 0.5 + 0.5) * width;
      const y = (-v.y * 0.5 + 0.5) * height;
      if (v.z > 1 || v.z < -1 || x < 0 || x > width || y < 0 || y > height) {
        label.el.style.display = 'none';
        continue;
      }
      if (label.w === 0) {
        label.el.style.display = 'block';
        label.w = label.el.offsetWidth; // measured once: the text does not change
      }
      shown.push(label);
      boxes.push({ x, y, w: label.w, h: 22 });
    }
    const kept = new Set(keepApart(boxes));
    shown.forEach((label, i) => {
      if (!kept.has(i)) {
        label.el.style.display = 'none';
        return;
      }
      label.el.style.display = 'block';
      label.el.style.transform = `translate(${Math.round(boxes[i].x)}px, ${Math.round(boxes[i].y)}px) translate(-50%, -50%)`;
    });
  }
}
