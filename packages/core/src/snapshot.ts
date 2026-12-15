import { classify } from './classify.ts';
import type { Change, CityJson, Commit } from './types.ts';

/**
 * A city from a list of files alone, when the history is not at hand.
 *
 * The list of files in a repository can be had in one request; its history cannot. So a
 * visitor who names a repository gets this first: every building where it will stand, at a
 * height guessed from the size of its file. It is not a replay. Nothing in it says who wrote
 * what or when, and the steps it is built in are an order of convenience, not commits.
 */

export interface TreeFile {
  path: string;
  /** bytes */
  size: number;
}

/** Bytes to a line, on average. Source code runs 25 to 40; the guess only has to put a file in the right tier. */
const BYTES_PER_LINE = 32;
/** files put up in one step, at most */
const STEP_FILES = 40;
/** steps a small repository is spread over, so that it is still worth watching */
const STEPS = 60;
/** the one name on every floor */
export const NO_HISTORY = '(no history)';

/** Lines of a file, guessed from its size. An empty file has none. */
export function linesFromBytes(size: number): number {
  return size <= 0 ? 0 : Math.max(1, Math.round(size / BYTES_PER_LINE));
}

/**
 * `name` is "owner/project", `head` what the files were listed at, `time` the moment the
 * city is dated to, in seconds.
 *
 * Files go up directory by directory. Source comes first and tests and docs after it,
 * because a test or a doc is put on the lot of the file it is about only if that file
 * already stands.
 */
export function cityFromTree(name: string, head: string, files: readonly TreeFile[], time: number): CityJson {
  const kept = files
    .filter((f) => classify(f.path) !== 'ignore')
    .map((f) => {
      const group = classify(f.path);
      return { ...f, late: group === 'test' || group === 'docs' ? 1 : 0, top: f.path.includes('/') ? f.path.slice(0, f.path.indexOf('/')) : '' };
    })
    .sort((a, b) => a.late - b.late || (a.top < b.top ? -1 : a.top > b.top ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const paths = kept.map((f) => f.path);
  const per = Math.max(1, Math.min(STEP_FILES, Math.ceil(kept.length / STEPS)));
  const commits: Commit[] = [];
  let step: Change[] = [];
  const close = (): void => {
    if (step.length > 0) commits.push([time, 0, '', step]);
    step = [];
  };
  kept.forEach((f, i) => {
    // a step never runs from one directory or one kind into the next
    const prev = kept[i - 1];
    if (step.length >= per || (prev && (prev.top !== f.top || prev.late !== f.late))) close();
    step.push([i, 'A', linesFromBytes(f.size), 0]);
  });
  close();

  return {
    version: 1,
    repo: { name, head, generatedAt: time },
    authors: [NO_HISTORY],
    paths,
    commits,
    tags: [],
    preview: true,
  };
}
