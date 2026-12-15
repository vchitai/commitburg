import { describe, expect, it } from 'vitest';
import { floorsFor, rawTier, tierFor } from '../src/index.ts';

describe('tiers', () => {
  it('maps line counts to tiers at the documented bounds', () => {
    expect([0, 29, 30, 149, 150, 399, 400, 999, 1000, 2999, 3000, 90000].map((n) => rawTier(n)))
      .toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });

  it('goes up immediately', () => {
    expect(tierFor(400, 3)).toBe(4);
    expect(tierFor(5000, 1)).toBe(6);
  });

  it('only drops a tier below 80% of the bound', () => {
    expect(tierFor(399, 4)).toBe(4);
    expect(tierFor(320, 4)).toBe(4);
    expect(tierFor(319, 4)).toBe(3);
  });

  it('does not flicker when a file hovers around a threshold', () => {
    let tier = 1;
    const seen: number[] = [];
    for (const lines of [390, 405, 395, 402, 398, 410, 385, 400]) {
      tier = tierFor(lines, tier);
      seen.push(tier);
    }
    expect(seen).toEqual([3, 4, 4, 4, 4, 4, 4, 4]);
  });

  it('can drop several tiers at once when a file is gutted', () => {
    expect(tierFor(10, 6)).toBe(1);
  });

  it('gives code buildings floors within the range of their tier', () => {
    expect(floorsFor('code', 1, 10)).toBe(1);
    expect(floorsFor('code', 2, 100)).toBe(2);
    expect(floorsFor('code', 3, 150)).toBe(3);
    expect(floorsFor('code', 3, 275)).toBe(4);
    expect(floorsFor('code', 4, 400)).toBe(3);
    expect(floorsFor('code', 4, 999)).toBe(5);
    expect(floorsFor('code', 5, 1000)).toBe(6);
    expect(floorsFor('code', 5, 2999)).toBe(11);
    expect(floorsFor('code', 6, 3000)).toBe(12);
    expect(floorsFor('code', 6, 500000)).toBe(20);
  });

  it('keeps other groups at one storey', () => {
    expect(floorsFor('docs', 5, 2000)).toBe(1);
    expect(floorsFor('infra', 3, 200)).toBe(1);
  });
});
