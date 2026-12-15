import { describe, expect, it } from 'vitest';
import { fetchSnapshot, parseRepo } from '../src/github.ts';

describe('parseRepo', () => {
  it('reads the ways people write a repository', () => {
    const want = { owner: 'pocketbase', name: 'pocketbase' };
    for (const s of [
      'pocketbase/pocketbase', '  pocketbase/pocketbase  ', 'github.com/pocketbase/pocketbase',
      'https://github.com/pocketbase/pocketbase', 'http://www.github.com/pocketbase/pocketbase/',
      'https://github.com/pocketbase/pocketbase.git', 'git@github.com:pocketbase/pocketbase.git',
      'https://github.com/pocketbase/pocketbase/tree/master/apis', 'https://github.com/pocketbase/pocketbase?tab=readme-ov-file#x',
    ]) expect(parseRepo(s), s).toEqual(want);
    expect(parseRepo('sindresorhus/ky')).toEqual({ owner: 'sindresorhus', name: 'ky' });
    expect(parseRepo('vercel/next.js')).toEqual({ owner: 'vercel', name: 'next.js' });
  });

  it('refuses what is not a repository on GitHub', () => {
    for (const s of ['', '   ', 'pocketbase', 'https://gitlab.com/a/b', 'https://example.com/a/b', '/etc/passwd', 'a b/c', 'a/b c', '../..', 'a/..', '-a/b', 'javascript:alert(1)//a/b']) {
      expect(parseRepo(s), s).toBeNull();
    }
  });
});

describe('fetchSnapshot', () => {
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers });
  const tree = { tree: [
    { path: 'src', type: 'tree' }, { path: 'src/a.ts', type: 'blob', size: 3200 },
    { path: 'src/a.test.ts', type: 'blob', size: 640 }, { path: 'README.md', type: 'blob', size: 900 },
    { path: 'vendor-sub', type: 'commit' },
  ] };

  it('asks GitHub twice and builds a preview from the files', async () => {
    const asked: string[] = [];
    const get = (async (url: string) => {
      asked.push(url);
      return url.includes('/git/trees/') ? json(tree) : json({ full_name: 'Acme/Thing', pushed_at: '2026-12-01T10:00:00Z' });
    }) as typeof fetch;
    const { city, truncated } = await fetchSnapshot({ owner: 'acme', name: 'thing' }, get);
    expect(asked.sort()).toEqual(['https://api.github.com/repos/acme/thing', 'https://api.github.com/repos/acme/thing/git/trees/HEAD?recursive=1']);
    expect(truncated).toBe(false);
    expect(city.preview).toBe(true);
    expect(city.repo.name).toBe('Acme/Thing');                         // as GitHub spells it
    expect(city.repo.generatedAt).toBe(Date.parse('2026-12-01T10:00:00Z') / 1000);
    expect([...city.paths].sort()).toEqual(['README.md', 'src/a.test.ts', 'src/a.ts']); // directories and submodules are not files
  });

  it('still builds when only the file list came back, and says when the list was cut short', async () => {
    const get = (async (url: string) => (url.includes('/git/trees/') ? json({ ...tree, truncated: true }) : json({}, 500))) as typeof fetch;
    const { city, truncated } = await fetchSnapshot({ owner: 'acme', name: 'thing' }, get);
    expect(truncated).toBe(true);
    expect(city.repo.name).toBe('acme/thing');
  });

  it('explains a missing repository and a used-up allowance in plain words', async () => {
    const missing = (async () => json({ message: 'Not Found' }, 404)) as typeof fetch;
    await expect(fetchSnapshot({ owner: 'acme', name: 'nope' }, missing)).rejects.toThrow(/no public repository called acme\/nope/);
    const limited = (async () => json({}, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' })) as typeof fetch;
    await expect(fetchSnapshot({ owner: 'acme', name: 'thing' }, limited)).rejects.toThrow(/sixty things an hour/);
    const empty = (async (url: string) => (url.includes('/git/trees/') ? json({ tree: [] }) : json({}))) as typeof fetch;
    await expect(fetchSnapshot({ owner: 'acme', name: 'thing' }, empty)).rejects.toThrow(/no files/);
  });
});
