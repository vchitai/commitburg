import { describe, expect, it } from 'vitest';
import { findFiles } from '../src/find.ts';
import { keepApart } from '../src/labels.ts';
import { stroll } from '../src/life.ts';
import { activity, ticks } from '../src/timeline.ts';
import type { Commit } from '@commitburg/core';

const paths = [
  'internal/auth/auth.go', 'internal/auth/auth_handler_test.go', 'internal/authz/policy.go',
  'docs/authentication.md', 'cmd/api/main.go', 'web/src/Login.tsx', 'internal/oauth/token.go',
];
const all = (): boolean => true;

describe('findFiles', () => {
  it('puts a name that starts with what was typed first, shorter paths before longer', () => {
    expect(findFiles('auth', paths, all).map((f) => f.path)).toEqual([
      'internal/auth/auth.go', 'docs/authentication.md', 'internal/auth/auth_handler_test.go', // names starting with it
      'internal/oauth/token.go', 'internal/authz/policy.go',                                    // only the path has it, shorter first
    ]);
  });

  it('ranks a name that merely contains it above a path that does', () => {
    expect(findFiles('ogin', paths, all).map((f) => f.path)).toEqual(['web/src/Login.tsx']);
    expect(findFiles('token', paths, all)[0].path).toBe('internal/oauth/token.go');
  });

  it('does not mind case, trims, and returns nothing for nothing', () => {
    expect(findFiles('  LOGIN ', paths, all).map((f) => f.file)).toEqual([5]);
    expect(findFiles('', paths, all)).toEqual([]);
    expect(findFiles('   ', paths, all)).toEqual([]);
    expect(findFiles('zzz', paths, all)).toEqual([]);
  });

  it('leaves out files with no building at this moment, and stops at the limit', () => {
    expect(findFiles('auth', paths, (f) => f !== 0).map((f) => f.file)).not.toContain(0);
    expect(findFiles('a', paths, all, 3)).toHaveLength(3);
  });
});

describe('activity', () => {
  const commit = (t: number, files: number): Commit => [t, 0, 's', Array.from({ length: files }, (_, i) => [i, 'M', 1, 0])];

  it('adds up the files changed in each stretch and scales to the busiest, square-rooted', () => {
    const bars = activity({ commits: [commit(0, 4), commit(1, 0), commit(2, 16), commit(3, 0)] }, 4);
    expect(bars).toEqual([0.5, 0, 1, 0]);
  });

  it('never has more bars than commits, and copes with none', () => {
    expect(activity({ commits: [commit(0, 1), commit(1, 1)] }, 180)).toHaveLength(2);
    expect(activity({ commits: [] }, 180)).toEqual([0]);
  });

  it('puts several commits in one bar when there are more commits than bars', () => {
    const bars = activity({ commits: Array.from({ length: 10 }, (_, i) => commit(i, i < 5 ? 1 : 3)) }, 2);
    expect(bars[1]).toBe(1);
    expect(bars[0]).toBeCloseTo(Math.sqrt(5 / 15));
  });
});

describe('ticks', () => {
  const day = 86_400;
  const at = (iso: string): number => Date.parse(iso) / 1000;
  const commits = (times: number[]): Commit[] => times.map((t) => [t, 0, 's', []]);

  it('marks where each year begins when the history is long', () => {
    const times = Array.from({ length: 40 }, (_, i) => at('2022-11-01T00:00:00Z') + i * 30 * day); // into 2026
    const marks = ticks({ commits: commits(times) });
    expect(marks.map((m) => m.label)).toEqual(['2022', '2023', '2024', '2025', '2026']);
    expect(marks[0].at).toBe(0);
    expect(marks[1].at).toBeCloseTo(3 / 40); // the first commit of 2023 is the fourth
  });

  it('marks months when the history is under a year and a half, naming the year where it starts or turns', () => {
    const times = Array.from({ length: 24 }, (_, i) => at('2026-10-05T00:00:00Z') + i * 7 * day); // October to March
    expect(ticks({ commits: commits(times) }).map((m) => m.label)).toEqual(['Oct 2026', 'Nov', 'Dec', 'Jan 2027', 'Feb', 'Mar']);
  });

  it('drops a mark that would sit on top of the one before it', () => {
    // 300 commits in 2024, then one each in 2025 and 2026: the last two marks would touch
    const times = [...Array.from({ length: 300 }, (_, i) => at('2024-01-01T00:00:00Z') + i * day), at('2025-06-01T00:00:00Z'), at('2026-06-01T00:00:00Z')];
    expect(ticks({ commits: commits(times) }).map((m) => m.label)).toEqual(['2024', '2025']);
  });

  it('does not turn the clock back on a commit dated before the one ahead of it, and gives a preview no marks', () => {
    const times = [at('2024-03-01T00:00:00Z'), at('2026-01-01T00:00:00Z'), at('2024-06-01T00:00:00Z'), at('2026-02-01T00:00:00Z')];
    expect(ticks({ commits: commits(times) }, 0).map((m) => m.label)).toEqual(['2024', '2026']);
    expect(ticks({ commits: commits(times), preview: true })).toEqual([]);
    expect(ticks({ commits: commits([5]) })).toEqual([]);
  });
});

describe('keepApart', () => {
  const box = (x: number, y: number, w = 60): { x: number; y: number; w: number; h: number } => ({ x, y, w, h: 22 });

  it('keeps the first of two labels that would overlap, in the order given', () => {
    expect(keepApart([box(100, 100), box(130, 105), box(300, 100)])).toEqual([0, 2]);
  });

  it('keeps labels that are side by side or stacked with room between', () => {
    expect(keepApart([box(100, 100), box(170, 100), box(100, 131)])).toEqual([0, 1, 2]);
  });

  it('judges a dropped label out of the way: it does not push others off', () => {
    // the second overlaps the first and is dropped; the third overlaps only the second, so it stays
    expect(keepApart([box(100, 100), box(150, 100), box(205, 100)])).toEqual([0, 2]);
  });
});

describe('stroll', () => {
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  const at = (along: number, turn: 1 | -1 = 1): number[] => stroll(70, -14, 6, 0.1, along, turn).map(round);

  it('keeps to the kerb all the way round the block', () => {
    for (let along = 0; along < 60; along += 0.37) {
      const [x, z] = at(along);
      expect(Math.max(Math.abs(x - 70), Math.abs(z + 14)), `after ${along}`).toBeCloseTo(3.1, 6);
    }
  });

  it('faces the way it walks, turning at each corner', () => {
    const quarter = Math.PI / 2;
    expect(at(1)).toEqual([round(70 - 3.1 + 1), round(-14 - 3.1), round(quarter)]); // along the near edge, heading +x
    expect(at(6.2 + 1)[2]).toBeCloseTo(0);                                           // down the side, heading +z
    expect(at(12.4 + 1)[2]).toBeCloseTo(-quarter);                                   // back along the far edge
    expect(Math.abs(at(18.6 + 1)[2])).toBeCloseTo(Math.PI);                          // and up the other side
  });

  it('comes back to where it started after one lap, and walks on smoothly through the corner', () => {
    expect(at(24.8)).toEqual(at(0));
    expect(at(-1)).toEqual(at(23.8));
    const before = at(6.19);
    const after = at(6.21);
    expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(0.03);
  });

  it('goes the other way round when told to, mirrored', () => {
    const [x, z, heading] = at(1, -1);
    expect([x, z]).toEqual([round(70 + 3.1 - 1), round(-14 - 3.1)]);
    expect(heading).toBeCloseTo(-Math.PI / 2);
  });
});
