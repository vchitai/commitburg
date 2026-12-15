import type { CityJson } from './types.ts';

/**
 * The most of the calendar's half of the running time that the wait before one commit may
 * take. With the default 45 seconds this is about a second of nothing happening.
 */
const QUIET_SHARE = 0.04;
/** ...but never less than this many commits' worth, so a short history keeps its real rhythm */
const QUIET_COMMITS = 8;

/**
 * When each commit lands during playback, as a share 0..1 of the total running time.
 * Half of the time follows the real calendar and half is spread evenly over commits,
 * so a busy first year does not blur past.
 *
 * A quiet stretch is cut short: four months without a commit would otherwise hold the
 * screen still for a third of the replay. The wait before a commit counts for at most
 * QUIET_SHARE of the calendar's half, and the time cut off is spread evenly over all
 * commits instead, so the replay still runs its full length.
 *
 * The result never decreases, even when commit dates in the history are out of order.
 */
export function playbackSchedule(city: Pick<CityJson, 'commits'>): Float64Array {
  const n = city.commits.length;
  const u = new Float64Array(n);
  if (n === 0) return u;

  // how long after the commit before it each commit came; a date out of order counts as no wait
  const wait = new Float64Array(n);
  let latest = city.commits[0][0];
  let span = 0;
  for (let i = 1; i < n; i++) {
    const t = city.commits[i][0];
    if (t > latest) {
      wait[i] = t - latest;
      span += wait[i];
      latest = t;
    }
  }

  const most = Math.max(QUIET_SHARE, QUIET_COMMITS / n);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    wait[i] = span > 0 ? Math.min(wait[i] / span, most) : 0;
    kept += wait[i];
  }
  // what the calendar gave up, or all of its half when every commit carries the same date
  const even = (0.5 + 0.5 * (1 - kept)) / n;

  let at = 0;
  for (let i = 0; i < n; i++) {
    at += even + 0.5 * wait[i];
    u[i] = Math.min(1, at);
  }
  u[n - 1] = 1;
  return u;
}
