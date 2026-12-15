import type { Group } from './types.ts';
import { defaultRules, type Rules } from './rules.default.ts';

/** Tier 1..6 from line count alone. */
export function rawTier(lines: number, thresholds: number[] = defaultRules.tierThresholds): number {
  let t = 1;
  for (const bound of thresholds) {
    if (lines >= bound) t++;
    else break;
  }
  return t;
}

/**
 * Tier with hysteresis: going up is immediate, going down only happens once the
 * file is below `hysteresis` of the lower bound of its current tier. Without this
 * a file hovering around a threshold makes its building flicker.
 */
export function tierFor(lines: number, prevTier: number, rules: Pick<Rules, 'tierThresholds' | 'hysteresis'> = defaultRules): number {
  const raw = rawTier(lines, rules.tierThresholds);
  if (raw >= prevTier) return raw;
  let t = prevTier;
  while (t > 1 && lines < rules.hysteresis * rules.tierThresholds[t - 2]) t--;
  return t;
}

/** [min floors, max floors, lines per extra floor] for code tiers 1..6. Starting values. */
const CODE_FLOORS: [number, number, number][] = [
  [1, 1, Infinity],
  [2, 2, Infinity],
  [3, 4, 125],
  [3, 5, 200],
  [6, 11, 335],
  [12, 20, 1000],
];

/** Floors of a building. Only main code grows floor by floor; other groups are one storey per tier. */
export function floorsFor(group: Group, tier: number, lines: number, thresholds: number[] = defaultRules.tierThresholds): number {
  if (group !== 'code') return 1;
  const [min, max, per] = CODE_FLOORS[tier - 1];
  const lower = tier === 1 ? 0 : thresholds[tier - 2];
  const extra = Number.isFinite(per) ? Math.floor(Math.max(0, lines - lower) / per) : 0;
  return Math.min(max, min + extra);
}
