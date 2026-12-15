/**
 * Finding a file by typing part of its name. Plain data, so it can be checked without a page.
 */

export interface Found {
  /** index into the list of paths */
  file: number;
  path: string;
}

/**
 * The files whose path contains what was typed, best first: a name that starts with it,
 * then a name that contains it, then a path that contains it; shorter paths first within
 * each, so `auth.go` comes before `auth_handler_test.go`. Case does not matter. `standing`
 * says which files have a building at this moment: the others cannot be flown to.
 */
export function findFiles(query: string, paths: readonly string[], standing: (file: number) => boolean, limit = 8): Found[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: [rank: number, length: number, file: number][] = [];
  paths.forEach((path, file) => {
    const lower = path.toLowerCase();
    const at = lower.indexOf(q);
    if (at < 0 || !standing(file)) return;
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    const rank = name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2;
    hits.push([rank, path.length, file]);
  });
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return hits.slice(0, limit).map(([, , file]) => ({ file, path: paths[file] }));
}
