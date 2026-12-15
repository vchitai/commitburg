import type { CityJson } from '@commitburg/core';

/**
 * What the strip above the timeline shows: how much each stretch of the history changed,
 * and where the years (or months) begin. Plain data, so it can be checked without a page.
 *
 * The timeline runs by commit, not by the calendar: every commit takes the same width.
 * So the strip does not show how many commits a month had. It shows how large they were.
 */

/**
 * Files changed in each of `bins` equal stretches of commits, scaled 0 to 1 against the
 * busiest stretch. Square-rooted, so one huge import does not flatten everything else.
 */
export function activity(city: Pick<CityJson, 'commits'>, bins: number): number[] {
  const n = city.commits.length;
  const count = Math.max(1, Math.min(bins, n));
  const out = new Array<number>(count).fill(0);
  city.commits.forEach((c, i) => {
    out[Math.min(count - 1, Math.floor((i * count) / n))] += c[3].length;
  });
  const most = Math.max(...out, 1);
  return out.map((v) => Math.sqrt(v / most));
}

export interface Tick {
  /** where along the timeline, 0 to 1 */
  at: number;
  label: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Where each year begins along the timeline, or each month when the whole history is
 * shorter than a year and a half. A mark sits at the first commit of its year or month.
 * Marks closer together than `gap` (a share of the width) are dropped, the later one going.
 * A preview has no dates of its own and gets no marks.
 */
export function ticks(city: Pick<CityJson, 'commits' | 'preview'>, gap = 0.07): Tick[] {
  const n = city.commits.length;
  if (n < 2 || city.preview) return [];
  let latest = -Infinity;
  const dates = city.commits.map((c) => new Date((latest = Math.max(latest, c[0])) * 1000)); // a date out of order does not turn the clock back
  const byMonth = dates[n - 1].getTime() - dates[0].getTime() < 548 * 86_400_000;
  const out: Tick[] = [];
  let seen = '';
  dates.forEach((d, i) => {
    const year = d.getUTCFullYear();
    const key = byMonth ? `${year}-${d.getUTCMonth()}` : `${year}`;
    if (key === seen) return;
    const first = seen === '';
    seen = key;
    const at = i / n;
    if (out.length > 0 && at - out[out.length - 1].at < gap) return;
    const month = MONTHS[d.getUTCMonth()];
    out.push({ at, label: byMonth ? (first || d.getUTCMonth() === 0 ? `${month} ${year}` : month) : `${year}` });
  });
  return out;
}
