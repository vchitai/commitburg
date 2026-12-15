import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Sim, type CityJson } from '@commitburg/core';
import { buildCity, generate, mergeByDay } from '../src/generate.ts';
import { parseLog } from '../src/parse.ts';

let dir: string;
let city: CityJson;

/** Run git with a fixed identity and clock so the fixture repo is the same every time. */
function git(args: string[], time: number, author = 'Ann A'): void {
  const date = `${time} +0000`;
  execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: 'x@example.com', GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: 'x@example.com', GIT_COMMITTER_DATE: date,
    },
    stdio: 'pipe',
  });
}

const T = 1_700_000_000;
const lines = (n: number, tag = 'l'): string => Array.from({ length: n }, (_, i) => `${tag}${i}`).join('\n') + '\n';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'commitburg-fixture-'));
  git(['init', '-q', '-b', 'main', '.'], T);

  // 1. initial import: code, a binary, a lockfile that must be ignored, a name with spaces
  writeFileSync(join(dir, 'foo.go'), lines(40));
  writeFileSync(join(dir, 'logo.png'), Buffer.from([0, 1, 2, 3, 0, 255]));
  writeFileSync(join(dir, 'go.sum'), lines(5));
  writeFileSync(join(dir, 'my notes.md'), lines(3));
  git(['add', '.'], T);
  git(['commit', '-q', '-m', 'one'], T);

  // 2. rename with an edit
  git(['mv', 'foo.go', 'bar.go'], T + 100);
  writeFileSync(join(dir, 'bar.go'), lines(40) + 'extra\n');
  git(['commit', '-q', '-am', 'two'], T + 100, 'Bob B');

  // 3. a side branch with two commits, merged with a merge commit
  git(['checkout', '-q', '-b', 'feat'], T + 200);
  writeFileSync(join(dir, 'feat.ts'), lines(10));
  git(['add', '.'], T + 200);
  git(['commit', '-q', '-m', 'f1'], T + 200, 'Bob B');
  writeFileSync(join(dir, 'feat.ts'), lines(25));
  git(['commit', '-q', '-am', 'f2'], T + 300, 'Bob B');
  git(['checkout', '-q', 'main'], T + 400);
  git(['merge', '-q', '--no-ff', 'feat', '-m', 'merge'], T + 400);
  git(['tag', 'v0.1.0'], T + 400);

  // 4. delete the binary; a commit that only touches an ignored file must vanish
  git(['rm', '-q', 'logo.png'], T + 500);
  git(['commit', '-q', '-m', 'del'], T + 500);
  writeFileSync(join(dir, 'go.sum'), lines(9));
  git(['commit', '-q', '-am', 'deps'], T + 600);

  // 5. machine-written files: one says so in its header, one is marked in .gitattributes,
  //    and one only talks about generation further down, which must not count
  writeFileSync(join(dir, 'types.d.ts'), '// GENERATED CODE - DO NOT MODIFY BY HAND\n' + lines(30));
  writeFileSync(join(dir, 'schema.ts'), lines(12));
  writeFileSync(join(dir, 'prose.go'), lines(10) + '// the id is automatically generated from the name\n');
  writeFileSync(join(dir, '.gitattributes'), 'schema.ts linguist-generated=true\n');
  git(['add', '.'], T + 700);
  git(['commit', '-q', '-m', 'gen'], T + 700);

  city = generate({ repo: dir, now: 0 });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('generate on a real repository', () => {
  it('follows the first parent and drops ignored-only commits', () => {
    // one, two, merge, del. The two branch commits are folded into the merge; "deps" is gone.
    expect(city.commits).toHaveLength(5);
    expect(city.commits.map((c) => c[0])).toEqual([T, T + 100, T + 400, T + 500, T + 700]);
    expect(city.authors).toEqual(['Ann A', 'Bob B']);
    expect(city.paths).not.toContain('go.sum');
  });

  it('records adds, binaries and odd file names', () => {
    const byPath = Object.fromEntries(city.commits[0][3].map((ch) => [city.paths[ch[0]], ch.slice(1)]));
    expect(byPath['foo.go']).toEqual(['A', 40, 0]);
    expect(byPath['logo.png']).toEqual(['A', 0, 0]);
    expect(byPath['my notes.md']).toEqual(['A', 3, 0]);
  });

  it('records a rename with both paths and its line counts', () => {
    const [p, kind, added, deleted, np] = city.commits[1][3][0];
    expect([city.paths[p], kind, added, deleted, city.paths[np!]]).toEqual(['foo.go', 'R', 1, 0, 'bar.go']);
    expect(city.commits[1][1]).toBe(1); // Bob
  });

  it('counts a merged branch once, as the merge commit', () => {
    const changes = city.commits[2][3];
    expect(changes).toHaveLength(1);
    expect([city.paths[changes[0][0]], ...changes[0].slice(1)]).toEqual(['feat.ts', 'A', 25, 0]);
  });

  it('records deletes and tags, and never an email address', () => {
    expect(city.commits[3][3].map((ch) => [city.paths[ch[0]], ch[1]])).toEqual([['logo.png', 'D']]);
    expect(city.tags).toEqual([[T + 400, 'v0.1.0']]);
    expect(JSON.stringify(city)).not.toContain('example.com');
  });

  it('replays into the expected city', () => {
    const sim = new Sim(city);
    sim.seek(sim.length);
    const standing = [...sim.buildings.values()].map((b) => [city.paths[b.path], b.group, b.lines]).sort();
    expect(standing).toEqual([
      ['.gitattributes', 'config', 1],
      ['bar.go', 'code', 41],
      ['feat.ts', 'code', 25],
      ['my notes.md', 'docs', 3],
      ['prose.go', 'code', 11],
      ['schema.ts', 'generated', 12],
      ['types.d.ts', 'generated', 31],
    ]);
    expect(sim.demolished).toBe(1);
  });

  it('flags machine-written files by header and by .gitattributes, not by loose talk', () => {
    const flagged = (city.generated ?? []).map((i) => city.paths[i]).sort();
    expect(flagged).toEqual(['schema.ts', 'types.d.ts']);
  });

  it('refuses a shallow clone with a message that says how to fix it', () => {
    const shallow = mkdtempSync(join(tmpdir(), 'commitburg-shallow-'));
    try {
      execFileSync('git', ['clone', '-q', '--depth', '1', `file://${dir}`, shallow], { stdio: 'pipe' });
      expect(() => generate({ repo: shallow })).toThrow(/fetch-depth: 0/);
    } finally {
      rmSync(shallow, { recursive: true, force: true });
    }
  });
});

describe('parseLog', () => {
  it('reads raw and numstat records, including a rename', () => {
    const raw =
      '\x01abc1234\x021700000000\x02Ann A\x02\0\n' +
      ':000000 100644 0000000 1111111 A\0a.go\0' +
      ':100644 100644 2222222 3333333 R075\0old name.go\0new.go\0' +
      '3\t0\ta.go\0' +
      '1\t2\t\0old name.go\0new.go\0';
    expect(parseLog(raw)).toEqual([{
      sha: 'abc1234', time: 1700000000, author: 'Ann A',
      changes: [
        { path: 'a.go', kind: 'A', added: 3, deleted: 0 },
        { path: 'old name.go', kind: 'R', added: 1, deleted: 2, newPath: 'new.go' },
      ],
    }]);
  });

  it('keeps a commit with no file changes so the caller can drop it', () => {
    expect(parseLog('\x01abc\x021\x02A\x02\0')).toEqual([{ sha: 'abc', time: 1, author: 'A', changes: [] }]);
  });
});

describe('buildCity', () => {
  const meta = { name: 'x/y', head: 'h', generatedAt: 0 };

  it('turns renames across the ignore boundary into adds and deletes', () => {
    const c = buildCity([{
      sha: 's', time: 1, author: 'A',
      changes: [
        { path: 'vendor/a.go', kind: 'R', added: 7, deleted: 0, newPath: 'pkg/a.go' },
        { path: 'pkg/b.go', kind: 'R', added: 0, deleted: 0, newPath: 'vendor/b.go' },
      ],
    }], meta, []);
    expect(c.commits[0][3].map((ch) => [c.paths[ch[0]], ch[1]])).toEqual([['pkg/a.go', 'A'], ['pkg/b.go', 'D']]);
  });

  it('merges same-day commits by one author once the history is too large', () => {
    const raw = [0, 1, 2, 3].map((i) => ({
      sha: `s${i}`, time: 86_400 * 10 + i * 60, author: i === 3 ? 'B' : 'A',
      changes: [{ path: `f${i}.go`, kind: 'A' as const, added: 1, deleted: 0 }],
    }));
    const merged = buildCity(raw, meta, [], { maxChanges: 2 });
    expect(merged.commits).toHaveLength(2);
    expect(merged.commits[0][3]).toHaveLength(3);
    expect(merged.commits[0][2]).toBe('s2'); // keeps the last sha and time of the merged run
    expect(buildCity(raw, meta, [], { maxChanges: 100 }).commits).toHaveLength(4);
    expect(mergeByDay([])).toEqual([]);
  });
});
