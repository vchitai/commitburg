import { describe, expect, it } from 'vitest';
import { classify, flavorOf, isTownHall, type Flavor, type Group } from '../src/index.ts';

describe('flavorOf', () => {
  const cases: [string, Flavor | null][] = [
    ['README.md', 'townhall'],
    ['README', 'townhall'],
    ['docs/README.md', null],          // only the root README is the town hall
    ['LICENSE', 'licence'],
    ['LICENSE.md', 'licence'],
    ['COPYING', 'licence'],
    ['CHANGELOG.md', null],
    ['package.json', 'depot'],
    ['go.mod', 'depot'],
    ['requirements.txt', 'depot'],     // a doc by extension, a depot by name
    ['ui/package.json', 'depot'],
    ['.gitignore', 'ignore'],
    ['.dockerignore', 'ignore'],
    ['.gitattributes', 'ignore'],
    ['.eslintrc.json', 'rules'],
    ['.prettierrc', 'rules'],
    ['.editorconfig', 'rules'],
    ['.golangci.yml', 'rules'],
    ['tsconfig.json', 'power'],
    ['.goreleaser.yaml', 'power'],
    ['.nvmrc', 'power'],
    ['config/app.yaml', null],
    ['src/main.go', null],
  ];

  it.each(cases)('%s -> %s', (path, flavor) => {
    const group = classify(path) as Group;
    expect(flavorOf(path, group)).toBe(flavor);
  });

  it('recognises the root README in any markup, and nothing else', () => {
    expect(isTownHall('readme.rst')).toBe(true);
    expect(isTownHall('README.zh-CN.md')).toBe(false);
    expect(isTownHall('pkg/README.md')).toBe(false);
  });
});
