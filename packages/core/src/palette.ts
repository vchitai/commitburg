import type { CityJson } from './types.ts';

/** 11 distinct colours plus grey. Provisional: still to be checked for colour-blind safety. */
export const AUTHOR_COLORS = [
  '#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#56B4E9',
  '#F0E442', '#882255', '#44AA99', '#999933', '#AA4499',
];
export const AUTHOR_GREY = '#9aa0a6';

/**
 * Colour slot per author index. The 11 authors with the most commits get their own
 * colour (slot 0..10); everyone else shares grey (slot 11). Ties go to the lower index.
 */
export function authorSlots(city: CityJson): number[] {
  const counts = new Array<number>(city.authors.length).fill(0);
  for (const c of city.commits) counts[c[1]]++;
  // bots commit a lot but build nothing worth a colour of its own
  const ranked = counts.map((n, i) => [city.authors[i].includes('[bot]') ? 0 : n, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const slots = new Array<number>(city.authors.length).fill(AUTHOR_COLORS.length);
  ranked.slice(0, AUTHOR_COLORS.length).forEach(([n, i], rank) => {
    if (n > 0) slots[i] = rank;
  });
  return slots;
}

export function authorColor(slot: number): string {
  return AUTHOR_COLORS[slot] ?? AUTHOR_GREY;
}
