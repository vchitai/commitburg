/**
 * Where the camera should look while the city builds itself, and how it turns at the end.
 * Plain numbers only, so it can be checked without a renderer.
 */

/** seconds for a burst of building to fade to about a third of its pull on the camera */
const FADE = 2.5;
/** one commit pulls on the camera as hard as this many buildings at most, however many it changed */
const COMMIT_PULL = 8;
/** seconds the camera stays with a neighbourhood before a busier one may take it away */
const DWELL = 2.5;
/** how much busier the other neighbourhood has to be */
const BUSIER = 1.3;
/** a neighbourhood with less than this left of its pull no longer holds the camera */
const FAINT = 0.05;

export interface Focus {
  x: number;
  z: number;
  /** how far the work in that neighbourhood lies from its middle, in world units */
  spread: number;
  /** 0 when nothing has been built for a while, toward 1 while building goes on */
  strength: number;
}

interface Spot { w: number; x: number; z: number; xx: number; zz: number }

/**
 * Remembers where building happened lately and picks one neighbourhood to watch.
 *
 * A commit often touches files all over town, so the middle of everything recent is the
 * middle of the city and says nothing. Instead the town is cut into squares, each square
 * keeps count of the building done in it, the counts fade with time, and the camera watches
 * the busiest square. It stays for a few seconds before a busier square may take it away,
 * so it does not flit about.
 */
export class Activity {
  private readonly spots = new Map<string, Spot>();
  private current: string | null = null;
  private held = 0;

  /** `cell` is the side of a square, in world units */
  constructor(private readonly cell: number) {}

  /** The places one commit built on. */
  note(places: readonly (readonly [number, number])[]): void {
    if (places.length === 0) return;
    const each = Math.min(1, COMMIT_PULL / places.length);
    for (const [x, z] of places) {
      const key = `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
      let s = this.spots.get(key);
      if (!s) this.spots.set(key, (s = { w: 0, x: 0, z: 0, xx: 0, zz: 0 }));
      s.w += each;
      s.x += each * x;
      s.z += each * z;
      s.xx += each * x * x;
      s.zz += each * z * z;
    }
    this.choose();
  }

  /** Let `dt` seconds pass. */
  fade(dt: number): void {
    const keep = Math.exp(-dt / FADE);
    for (const [key, s] of this.spots) {
      s.w *= keep;
      s.x *= keep;
      s.z *= keep;
      s.xx *= keep;
      s.zz *= keep;
      if (s.w < 1e-3) this.spots.delete(key);
    }
    this.held += dt;
    this.choose();
  }

  clear(): void {
    this.spots.clear();
    this.current = null;
    this.held = 0;
  }

  private choose(): void {
    let best: string | null = null;
    let most = 0;
    for (const [key, s] of this.spots) {
      if (s.w > most) {
        most = s.w;
        best = key;
      }
    }
    const now = this.current === null ? undefined : this.spots.get(this.current);
    const stay = now !== undefined && now.w >= FAINT && (this.held < DWELL || most <= now.w * BUSIER);
    if (stay || best === this.current) return;
    this.current = best;
    this.held = 0;
  }

  /** The neighbourhood to watch, or null when nothing has been built lately. */
  focus(): Focus | null {
    const s = this.current === null ? undefined : this.spots.get(this.current);
    if (!s) return null;
    const x = s.x / s.w;
    const z = s.z / s.w;
    const spread = Math.sqrt(Math.max(0, s.xx / s.w - x * x) + Math.max(0, s.zz / s.w - z * z));
    return { x, z, spread, strength: 1 - Math.exp(-1.5 * s.w) };
  }
}

/**
 * How far to turn between two moments of a single full turn that takes `duration` seconds:
 * the angle in radians from second `from` to second `to`. Slow to start and slow to stop.
 * The angles of the whole turn add up to exactly one circle.
 */
export function turnBetween(from: number, to: number, duration: number): number {
  const eased = (t: number): number => {
    const u = Math.min(1, Math.max(0, t / duration));
    return u * u * (3 - 2 * u);
  };
  return 2 * Math.PI * (eased(to) - eased(from));
}

/**
 * The furthest the eye may pull back from the place it looks at: far enough to take in the
 * whole island with a rim of sea, and no further, where it would be a speck on open water.
 * `reach` is half the island's width, `aspect` the window's width over its height: a narrow
 * window has to stand further back to fit the island's width.
 */
export function farthest(reach: number, aspect: number): number {
  return Math.max(60, reach * Math.max(2.2, 2.85 / aspect));
}
