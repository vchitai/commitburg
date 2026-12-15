import { describe, expect, it } from 'vitest';
import { Activity, farthest, turnBetween } from '../src/camera.ts';

/** squares 14 wide, as in the viewer: two blocks */
const watch = (): Activity => new Activity(14);

describe('Activity', () => {
  it('has nothing to look at before anything is built', () => {
    expect(watch().focus()).toBeNull();
  });

  it('looks at the middle of what was built in one neighbourhood', () => {
    const a = watch();
    a.note([[15, 20], [16.5, 20], [18, 20]]);
    const f = a.focus()!;
    expect(f.x).toBeCloseTo(16.5);
    expect(f.z).toBeCloseTo(20);
    expect(f.spread).toBeLessThan(2);
    expect(f.strength).toBeGreaterThan(0.9);
  });

  it('picks the busiest neighbourhood when one commit builds all over town', () => {
    const a = watch();
    a.note([[-40, -40], [40, 40], [-40, 40], [60, -30], [61.5, -30], [63, -30]]);
    const f = a.focus()!;
    expect(f.x).toBeCloseTo(61.5); // not the middle of the six, which is a field nobody built on
    expect(f.z).toBeCloseTo(-30);
    expect(f.spread).toBeLessThan(2);
  });

  it('lets go as time passes, and keeps looking where the last work was', () => {
    const a = watch();
    a.note([[30, -10]]);
    const fresh = a.focus()!.strength;
    a.fade(2.5);
    const later = a.focus()!;
    expect(later.strength).toBeLessThan(fresh);
    expect(later.x).toBeCloseTo(30);
    expect(later.z).toBeCloseTo(-10);
    a.fade(60);
    expect(a.focus()).toBeNull();
  });

  it('stays with a neighbourhood for a while before a busier one takes the camera', () => {
    const a = watch();
    a.note([[0, 0], [1, 0]]);
    a.fade(0.5);
    a.note([[100, 0], [101, 0], [102, 0], [103, 0], [104, 0]]); // busier, but too soon
    expect(a.focus()!.x).toBeLessThan(2);
    a.fade(1);
    expect(a.focus()!.x).toBeLessThan(2);
    a.fade(1.2); // 2.7 seconds with the first: now it may go
    expect(a.focus()!.x).toBeGreaterThan(99);
  });

  it('does not leave for a neighbourhood that is only a little busier', () => {
    const a = watch();
    a.note([[0, 0], [1, 0], [2, 0], [3, 0]]);
    a.fade(3);
    a.note([[0, 0], [1, 0], [2, 0], [3, 0]]);
    a.note([[100, 0], [101, 0], [102, 0], [103, 0], [104, 0]]);
    expect(a.focus()!.x).toBeLessThan(4); // 5 against a little over 5: not worth the trip
  });

  it('moves on at once when the neighbourhood it was watching has gone quiet', () => {
    const a = watch();
    a.note([[0, 0]]);
    a.fade(8); // faint by now
    a.note([[100, 0]]);
    expect(a.focus()!.x).toBeCloseTo(100);
  });

  it('does not let one huge commit hold the camera for long', () => {
    const big = watch();
    big.note(Array.from({ length: 500 }, (_, i): [number, number] => [i % 10, Math.floor(i / 50)]));
    const small = watch();
    small.note(Array.from({ length: 8 }, (_, i): [number, number] => [i, 0]));
    big.fade(10);
    small.fade(10);
    expect(big.focus()!.strength).toBeCloseTo(small.focus()!.strength, 6);
  });

  it('forgets on clear', () => {
    const a = watch();
    a.note([[1, 1]]);
    a.clear();
    expect(a.focus()).toBeNull();
  });
});

describe('turnBetween', () => {
  it('adds up to one full circle however the time is cut into frames', () => {
    for (const step of [1 / 120, 1 / 60, 0.1, 0.37]) {
      let angle = 0;
      for (let t = 0; t < 12; t += step) angle += turnBetween(t, t + step, 12);
      expect(angle).toBeCloseTo(2 * Math.PI, 9);
    }
  });

  it('starts and stops slowly and never turns back', () => {
    const first = turnBetween(0, 0.1, 12);
    const middle = turnBetween(6, 6.1, 12);
    const last = turnBetween(11.9, 12, 12);
    expect(first).toBeGreaterThan(0);
    expect(middle).toBeGreaterThan(10 * first);
    expect(last).toBeCloseTo(first, 6);
    expect(turnBetween(12, 13, 12)).toBe(0);
  });
});

describe('farthest', () => {
  /** how much of the ground a 45 degree view takes in at a distance, across the window: half of it */
  const halfWidth = (distance: number, aspect: number): number => distance * Math.tan(Math.PI / 8) * aspect;

  it('lets the eye back far enough to see the whole island, in proportion to its size', () => {
    expect(farthest(100, 1.6)).toBeCloseTo(220);
    expect(farthest(500, 1.6)).toBeCloseTo(1100);
    expect(halfWidth(farthest(100, 1.6), 1.6)).toBeGreaterThan(100);
  });

  it('stands further back in a narrow window, so the island still fits across it', () => {
    expect(farthest(100, 0.8)).toBeGreaterThan(farthest(100, 1.6));
    for (const aspect of [0.5, 0.8, 1, 1.3]) expect(halfWidth(farthest(100, aspect), aspect)).toBeGreaterThan(100);
  });

  it('never pins the eye too close to a very small island', () => {
    expect(farthest(10, 1.6)).toBe(60);
  });
});
