import type { PublicKind } from '@commitburg/core';
import type { ModelSpec } from './assets.ts';

/**
 * Public buildings, put together from the wall and roof pieces of Kenney's Fantasy Town Kit.
 * No free pack has a ready-made school or library in the City Kit style, so these are built
 * the way the stacked towers are: piece by piece, one instanced copy each.
 *
 * Everything is laid out around the middle of the square, with the front toward +z.
 */

const PACK = 'fantasy-town-kit';
/** one cell of the kit, in world units, at the scale the pieces are loaded with */
const CELL = 0.5;
const QUARTER = Math.PI / 2;

const PIECES = [
  'wall', 'wall-door', 'wall-window-glass', 'wall-window-shutters', 'wall-window-small',
  'roof-high', 'roof-high-left', 'roof-high-right', 'roof-high-point', 'pillar-stone', 'lantern',
];
/** The grey-stone palette of the kit: its default one has roofs in two colours that read as languages. */
export const PUBLIC_MODELS: Record<string, ModelSpec> = Object.fromEntries(
  PIECES.map((file) => [`pub:${file}`, { pack: PACK, file, scale: CELL, texture: 'variation-a.png' }]),
);

export type Placed = [key: string, x: number, y: number, z: number, rot: number];

/**
 * A hall `cells` wide and two cells deep. A wall piece stands on the +x edge of its cell,
 * so it is turned to face outward on each side; a roof piece has its eave toward -x.
 */
function hall(cells: number, storeys: number, out: Placed[]): void {
  const front = CELL / 2;
  const back = -CELL / 2;
  const xOf = (i: number): number => (i - (cells - 1) / 2) * CELL;
  const door = Math.floor(cells / 2);
  for (let s = 0; s < storeys; s++) {
    const y = s * CELL;
    for (let i = 0; i < cells; i++) {
      const window = s === 0 ? 'pub:wall-window-glass' : 'pub:wall-window-shutters';
      out.push([s === 0 && i === door ? 'pub:wall-door' : window, xOf(i), y, front, -QUARTER]);
      out.push([i % 2 === 0 ? 'pub:wall' : 'pub:wall-window-small', xOf(i), y, back, QUARTER]);
    }
    for (const z of [front, back]) {
      out.push(['pub:wall-window-small', xOf(cells - 1), y, z, 0]);
      out.push(['pub:wall-window-small', xOf(0), y, z, Math.PI]);
    }
  }
  const y = storeys * CELL;
  for (let i = 0; i < cells; i++) {
    const end = i === 0 ? -1 : i === cells - 1 ? 1 : 0;
    out.push([end < 0 ? 'pub:roof-high-left' : end > 0 ? 'pub:roof-high-right' : 'pub:roof-high', xOf(i), y, front, QUARTER]);
    out.push([end < 0 ? 'pub:roof-high-right' : end > 0 ? 'pub:roof-high-left' : 'pub:roof-high', xOf(i), y, back, -QUARTER]);
  }
}

/** A tower one cell square: four walls a storey, a pointed roof. */
function tower(x: number, z: number, storeys: number, out: Placed[]): void {
  for (let s = 0; s < storeys; s++) {
    const key = s === storeys - 1 ? 'pub:wall-window-shutters' : s % 2 === 0 ? 'pub:wall-window-small' : 'pub:wall';
    for (let side = 0; side < 4; side++) out.push([key, x, s * CELL, z, side * QUARTER]);
  }
  out.push(['pub:roof-high-point', x, storeys * CELL, z, 0]);
}

const cache = new Map<PublicKind, Placed[]>();

/** The pieces of one public building. The three kinds differ in outline, so they can be told apart from afar. */
export function publicPieces(kind: PublicKind): Placed[] {
  let out = cache.get(kind);
  if (out) return out;
  out = [];
  if (kind === 'school') {
    // long and low, with lanterns at the door
    hall(5, 1, out);
    for (const x of [-0.42, 0.42]) out.push(['pub:lantern', x, 0, CELL + 0.2, 0]);
  } else if (kind === 'library') {
    // tall and narrow behind a row of columns two storeys high
    hall(3, 2, out);
    for (const x of [-0.6, -0.2, 0.2, 0.6]) {
      out.push(['pub:pillar-stone', x, 0, CELL + 0.14, 0]);
      out.push(['pub:pillar-stone', x, CELL, CELL + 0.14, 0]);
    }
  } else {
    // the landmark: a two-storey hall with two towers rising behind it, the taller one on the right.
    // The towers stand behind rather than beside the hall so the whole fits the square.
    hall(5, 2, out);
    tower(1, -0.75, 5, out);
    tower(-1, -0.75, 4, out);
    for (const x of [-0.42, 0.42]) out.push(['pub:lantern', x, 0, CELL + 0.2, 0]);
  }
  cache.set(kind, out);
  return out;
}
