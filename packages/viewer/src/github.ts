import { cityFromTree, type CityJson, type TreeFile } from '@commitburg/core';

/**
 * A city for a repository named in the address bar, from what github.com tells anyone who
 * asks: the list of files as it is now. Two requests, no sign-in. GitHub allows a visitor
 * sixty such requests an hour.
 */

export interface RepoRef {
  owner: string;
  name: string;
}

const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/; // an account
const PROJECT = /^[A-Za-z0-9._-]+$/;

/**
 * Reads "owner/project", a github.com address (with or without https, a branch, a file or
 * .git after it) or an ssh address. Null when it is none of these.
 */
export function parseRepo(input: string): RepoRef | null {
  let s = input.trim();
  if (!s) return null;
  s = s.replace(/^git@github\.com:/i, '').replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('/')) return null; // some other site, or a path
  s = s.replace(/[?#].*$/, '');
  const [owner, raw] = s.split('/');
  if (!owner || !raw) return null;
  const name = raw.replace(/\.git$/i, '');
  if (!NAME.test(owner) || !PROJECT.test(name) || name === '.' || name === '..') return null;
  return { owner, name };
}

interface TreeResponse {
  tree?: { path: string; type: string; size?: number }[];
  truncated?: boolean;
}

/** What went wrong, in words for the person who typed the name. */
function explain(res: Response, repo: RepoRef): string {
  const who = `${repo.owner}/${repo.name}`;
  if (res.status === 404) return `GitHub has no public repository called ${who}. Private repositories cannot be read from here.`;
  if (res.status === 409) return `${who} is empty: it has no files yet.`;
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    const at = reset ? new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'in an hour';
    return `GitHub lets a visitor look up sixty things an hour without signing in, and this network has used them. Try again at ${at}.`;
  }
  return `GitHub answered ${res.status} for ${who}.`;
}

export interface Snapshot {
  city: CityJson;
  /** true when GitHub cut the list short: the repository has more files than one answer holds */
  truncated: boolean;
}

export async function fetchSnapshot(repo: RepoRef, get: typeof fetch = fetch): Promise<Snapshot> {
  const base = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
  const headers = { Accept: 'application/vnd.github+json' };
  const [treeRes, infoRes] = await Promise.all([
    get(`${base}/git/trees/HEAD?recursive=1`, { headers }),
    get(base, { headers }).catch(() => null), // only for the exact name and the date: the city does without
  ]);
  if (!treeRes.ok) throw new Error(explain(treeRes, repo));
  const body = (await treeRes.json()) as TreeResponse;
  const files: TreeFile[] = [];
  for (const e of body.tree ?? []) {
    if (e.type === 'blob') files.push({ path: e.path, size: e.size ?? 0 });
  }
  if (files.length === 0) throw new Error(`${repo.owner}/${repo.name} has no files to build from.`);

  let name = `${repo.owner}/${repo.name}`;
  let time = Math.floor(Date.now() / 1000);
  if (infoRes?.ok) {
    const info = (await infoRes.json()) as { full_name?: string; pushed_at?: string };
    if (info.full_name) name = info.full_name;
    const pushed = info.pushed_at ? Date.parse(info.pushed_at) : NaN;
    if (Number.isFinite(pushed)) time = Math.floor(pushed / 1000);
  }
  return { city: cityFromTree(name, 'HEAD', files, time), truncated: body.truncated === true };
}
