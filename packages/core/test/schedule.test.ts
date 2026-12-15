import { describe, expect, it } from 'vitest';
import { playbackSchedule, type Commit } from '../src/index.ts';

const commits = (times: number[]): Commit[] => times.map((t) => [t, 0, 's', []]);

describe('playbackSchedule', () => {
  it('ends at 1 and never goes backwards, even with out-of-order dates', () => {
    const u = playbackSchedule({ commits: commits([100, 50, 400, 300, 1000]) });
    expect(u[u.length - 1]).toBe(1);
    for (let i = 1; i < u.length; i++) expect(u[i]).toBeGreaterThanOrEqual(u[i - 1]);
  });

  it('blends calendar time with an even spread', () => {
    // three commits on day 0, one much later: pure calendar time would bunch the first three at 0
    const u = playbackSchedule({ commits: commits([0, 0, 0, 1000]) });
    expect(Array.from(u)).toEqual([0.125, 0.25, 0.375, 1]);
  });

  it('does not hold the screen still through a quiet stretch', () => {
    // a commit a day for 150 days, four months of nothing, then a commit a day again
    const day = 86_400;
    const times = [
      ...Array.from({ length: 150 }, (_, i) => i * day),
      ...Array.from({ length: 150 }, (_, i) => (270 + i) * day),
    ];
    const u = playbackSchedule({ commits: commits(times) });
    const gaps = Array.from(u, (v, i) => v - (i ? u[i - 1] : 0));
    expect(u[u.length - 1]).toBe(1);
    // the wait across the quiet months is the longest of the replay, but a pause and not a freeze:
    // under 3% of the running time, where the calendar alone would have asked for 14%
    const longest = Math.max(...gaps);
    expect(gaps.indexOf(longest)).toBe(150);
    expect(longest).toBeLessThan(0.03);
    expect(longest).toBeGreaterThan(4 * gaps[10]);
    // the time cut off went to the commits, evenly
    expect(gaps[10]).toBeCloseTo(gaps[200], 10);
    expect(gaps[10]).toBeGreaterThan(0.5 / times.length);
  });

  it('keeps the real rhythm of a short history', () => {
    // six commits: too few for any one wait to be cut
    const u = playbackSchedule({ commits: commits([0, 10, 20, 30, 40, 1000]) });
    expect(u[5] - u[4]).toBeCloseTo(0.5 / 6 + 0.5 * (960 / 1000), 10);
  });

  it('handles empty and single-moment histories', () => {
    expect(playbackSchedule({ commits: [] })).toHaveLength(0);
    expect(Array.from(playbackSchedule({ commits: commits([7, 7]) }))).toEqual([0.5, 1]);
  });
});
