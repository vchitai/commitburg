import type { Kind } from '@commitburg/core';

/**
 * Format passed to `git log`. \x01 opens a commit, \x02 separates header fields.
 * Neither byte can appear in a path once `-z` is on, so splitting on them is safe.
 */
export const LOG_FORMAT = '%x01%h%x02%ct%x02%an%x02';

export const LOG_ARGS = [
  'log', '--first-parent', '--reverse', '--diff-merges=first-parent',
  '--raw', '--numstat', '-M', '-z', `--format=${LOG_FORMAT}`,
];

export interface RawChange {
  path: string;
  kind: Kind;
  added: number;
  deleted: number;
  /** R only */
  newPath?: string;
}

export interface RawCommit {
  sha: string;
  time: number;
  author: string;
  changes: RawChange[];
}

/**
 * Parse the output of `git log` run with LOG_ARGS.
 *
 * With `-z` each commit body is a run of NUL-terminated tokens:
 *   raw:      ":100644 100644 <sha> <sha> M" NUL path NUL          (R/C: two paths)
 *   numstat:  "3\t1\tpath" NUL        or, for a rename,   "3\t1\t" NUL old NUL new NUL
 * Binary files report "-\t-". --raw gives the kind, --numstat the line counts.
 */
export function parseLog(raw: string): RawCommit[] {
  const commits: RawCommit[] = [];
  for (const chunk of raw.split('\x01')) {
    if (!chunk) continue;
    const [sha, time, author, body = ''] = chunk.split('\x02');
    const tokens = body.split('\0');
    const kinds = new Map<string, { kind: Kind; from?: string }>();
    const changes: RawChange[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].replace(/^\n+/, '');
      if (!tok) continue;

      if (tok.startsWith(':')) {
        const status = tok.slice(tok.lastIndexOf(' ') + 1);
        const letter = status[0];
        if (letter === 'R' || letter === 'C') {
          const from = tokens[++i];
          const to = tokens[++i];
          // A copy leaves the original in place, so for the city it is simply a new file.
          kinds.set(to, letter === 'R' ? { kind: 'R', from } : { kind: 'A' });
        } else {
          const path = tokens[++i];
          kinds.set(path, { kind: letter === 'A' ? 'A' : letter === 'D' ? 'D' : 'M' });
        }
        continue;
      }

      const m = tok.match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/);
      if (!m) continue;
      const added = m[1] === '-' ? 0 : Number(m[1]);
      const deleted = m[2] === '-' ? 0 : Number(m[2]);
      let path = m[3];
      if (path === '') {
        i++; // old name, already known from --raw
        path = tokens[++i];
      }
      const k = kinds.get(path) ?? { kind: 'M' as Kind };
      if (k.kind === 'R' && k.from !== undefined) {
        changes.push({ path: k.from, kind: 'R', added, deleted, newPath: path });
      } else {
        changes.push({ path, kind: k.kind, added, deleted });
      }
    }
    commits.push({ sha, time: Number(time), author, changes });
  }
  return commits;
}
