import { describe, expect, it } from 'vitest';
import { Governor, Pace, regionSize, startingDetail, steps } from '../src/quality.ts';

const run = (g: Governor, ms: number, frames: number): (number | null)[] => Array.from({ length: frames }, () => g.frame(ms));

describe('steps', () => {
  it('starts a larger city with a shorter view of the full models', () => {
    expect(startingDetail(2700)).toBe(260);
    expect(startingDetail(9000)).toBe(140);
    expect(startingDetail(22000)).toBe(100);
  });

  it('draws a city of a few thousand files whole, and a large one by regions', () => {
    expect(regionSize(2700)).toBe(0);
    expect(regionSize(6000)).toBe(0);
    expect(regionSize(6001)).toBeGreaterThan(0);
  });

  it('never gives back on a later step what an earlier one gave up', () => {
    for (const n of [100, 9000, 50000]) {
      const list = steps(n);
      expect(list[0]).toEqual({ detail: startingDetail(n), pixels: 2, shadows: true });
      for (let i = 1; i < list.length; i++) {
        expect(list[i].detail).toBeLessThanOrEqual(list[i - 1].detail);
        expect(list[i].pixels).toBeLessThanOrEqual(list[i - 1].pixels);
        expect(Number(list[i].shadows)).toBeLessThanOrEqual(Number(list[i - 1].shadows));
      }
      expect(list[list.length - 1].shadows).toBe(false);
    }
  });
});

describe('Governor', () => {
  it('leaves a machine that keeps up alone', () => {
    const g = new Governor(5);
    expect(run(g, 16.7, 2000).every((r) => r === null)).toBe(true);
    expect(g.level).toBe(0);
  });

  it('steps down once when frames stay slow, then waits before judging again', () => {
    const g = new Governor(5);
    const first = run(g, 40, 100);
    expect(first.filter((r) => r !== null)).toEqual([1]);
    expect(first.indexOf(1)).toBe(89);            // ninety slow frames, no sooner
    // each further step needs ninety fresh frames and at least 2.5 seconds
    const next = run(g, 40, 200);
    expect(next.filter((r) => r !== null)).toEqual([2, 3]);
  });

  it('is not moved by a few bad frames among good ones', () => {
    const g = new Governor(5);
    for (let i = 0; i < 3000; i++) expect(g.frame(i % 10 === 0 ? 120 : 12)).toBeNull();
  });

  it('does not count a tab coming back as a slow frame', () => {
    const g = new Governor(5);
    for (let i = 0; i < 500; i++) expect(g.frame(i % 2 ? 9000 : 14)).toBeNull();
  });

  it('stops at the last step and never steps back up', () => {
    const g = new Governor(3);
    run(g, 60, 2000);
    expect(g.level).toBe(2);
    run(g, 5, 2000);
    expect(g.level).toBe(2);
  });
});

describe('Pace', () => {
  const frames = (pace: Pace, from: number, every: number, count: number): boolean[] => Array.from({ length: count }, (_, i) => pace.skip(from + i * every));

  it('draws every frame while something is happening, and for a moment after', () => {
    const pace = new Pace();
    pace.stir(1000);
    expect(frames(pace, 1000, 1000 / 60, 54)).not.toContain(true); // 0.9 s
    expect(pace.calm).toBe(false);
  });

  it('draws every other frame of a calm town on a 60 Hz screen', () => {
    const pace = new Pace();
    pace.stir(0);
    expect(frames(pace, 2000, 1000 / 60, 6)).toEqual([false, true, false, true, false, true]);
    expect(pace.calm).toBe(true);
  });

  it('draws every fourth on a 120 Hz screen: the same thirty a second', () => {
    const pace = new Pace();
    pace.stir(0);
    expect(frames(pace, 2000, 1000 / 120, 9)).toEqual([false, true, true, true, false, true, true, true, false]);
  });

  it('is back to every frame the moment something stirs', () => {
    const pace = new Pace();
    pace.stir(0);
    frames(pace, 2000, 1000 / 60, 3);
    pace.stir(2040);
    expect(frames(pace, 2050, 1000 / 60, 4)).toEqual([false, false, false, false]);
  });
});
