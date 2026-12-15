/**
 * Draws less when the machine cannot keep up, so a large city on a small laptop still moves.
 * Plain numbers only, so it can be checked without a renderer.
 */

export interface Quality {
  /** regions further than this from the camera are drawn with stand-ins, in world units */
  detail: number;
  /** most device pixels to a CSS pixel */
  pixels: number;
  shadows: boolean;
}

/** Above this many files a city is drawn region by region, the far regions cheaply. */
export const LARGE = 6000;

/**
 * Side of the regions a city is drawn in, in world units, or 0 to draw it whole.
 *
 * A region costs a draw call for every kind of model in it, and on the machines measured a
 * draw call costs about as much as eight thousand triangles. A city of a few thousand files
 * is cheaper drawn whole: measured on one of 2,745 files, regions made a frame slower, not
 * faster. A city of twenty thousand is another matter.
 */
export function regionSize(buildings: number): number {
  return buildings <= LARGE ? 0 : 84;
}

/** How far the full models are drawn to begin with. A larger city starts out with a shorter view of them. */
export function startingDetail(buildings: number): number {
  return buildings <= LARGE ? 260 : buildings <= 15000 ? 140 : 100;
}

/** The steps down, gentlest first. Each keeps what the ones before it gave up. */
export function steps(buildings: number): Quality[] {
  const d = startingDetail(buildings);
  return [
    { detail: d, pixels: 2, shadows: true },
    { detail: Math.min(d, 140), pixels: 1.5, shadows: true },
    { detail: Math.min(d, 100), pixels: 1.5, shadows: true },
    { detail: Math.min(d, 100), pixels: 1, shadows: true },
    { detail: 70, pixels: 1, shadows: false },
  ];
}

/** frames looked at before deciding */
const WINDOW = 90;
/** a frame slower than this, in milliseconds, is too slow: under 40 a second */
const SLOW = 25;
/** a gap this long is the tab coming back from somewhere, not a slow frame */
const GAP = 250;
/** seconds to wait after a step down before judging again */
const SETTLE = 2.5;

/**
 * Watches frame times and says when to take the next step down. It steps down when the
 * middle frame of the last ninety was too slow, never on one bad frame, and never back up:
 * a city that needed less detail a minute ago needs it now.
 */
export class Governor {
  private readonly times: number[] = [];
  private rest = SETTLE;
  level = 0;

  constructor(private readonly levels: number) {}

  /** One frame took `ms`. Returns the new level when it is time to step down, else null. */
  frame(ms: number): number | null {
    if (ms > GAP || ms <= 0) return null;
    this.rest -= ms / 1000;
    this.times.push(ms);
    if (this.times.length > WINDOW) this.times.shift();
    if (this.rest > 0 || this.times.length < WINDOW || this.level >= this.levels - 1) return null;
    const middle = [...this.times].sort((a, b) => a - b)[WINDOW >> 1];
    if (middle <= SLOW) return null;
    this.level++;
    this.times.length = 0;
    this.rest = SETTLE;
    return this.level;
  }
}

/** how long after the last thing happened the town counts as calm, in milliseconds */
const CALM_AFTER = 900;
/** the least time between two frames of a calm town: every other frame of a 60 Hz screen, every fourth at 120 Hz */
const CALM_FRAME = 30;

/**
 * Says which frames may be left out. With the replay paused, the camera at rest and nothing
 * being built, all that moves is scenery: people walking, clouds drifting. Thirty frames a
 * second show that as well as sixty, and the machine does half the work, or less, for as
 * long as the page is left open.
 */
export class Pace {
  private stirredAt = -Infinity;
  private drawnAt = -Infinity;
  private wasCalm = false;

  /** Something happened that should be seen at the full rate: the replay ran, the camera moved, a building changed. */
  stir(now: number): void {
    this.stirredAt = now;
  }

  /** Whether the last frame asked about found the town calm. */
  get calm(): boolean {
    return this.wasCalm;
  }

  /** True when the frame at `now` should be left out. */
  skip(now: number): boolean {
    this.wasCalm = now - this.stirredAt > CALM_AFTER;
    if (this.wasCalm && now - this.drawnAt < CALM_FRAME) return true;
    this.drawnAt = now;
    return false;
  }
}
