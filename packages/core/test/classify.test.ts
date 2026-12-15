import { describe, expect, it } from 'vitest';
import { classify, languageOf, testedSourceCandidates } from '../src/index.ts';

describe('classify', () => {
  const cases: [string, ReturnType<typeof classify>][] = [
    // 0. ignore
    ['vendor/github.com/x/y.go', 'ignore'],
    ['web/node_modules/a/index.js', 'ignore'],
    ['dist/app.js', 'ignore'],
    ['go.sum', 'ignore'],
    ['ui/package-lock.json', 'ignore'],
    ['static/app.min.js', 'ignore'],
    // 0b. machine-written
    ['api/user.pb.go', 'generated'],
    ['internal/mock_gen.go', 'generated'],
    ['api/user_pb2.py', 'generated'],
    ['pkg/zz_generated.deepcopy.go', 'generated'],
    ['lib/model.g.dart', 'generated'],
    ['db/query.sql.go', 'generated'],
    ['plugins/types/generated/types.d.ts', 'generated'],
    ['src/__snapshots__/a.test.ts.snap', 'generated'],
    ['internal/generator.go', 'code'],   // a generator is hand-written
    // 1. test, before anything can take it for main code
    ['cmd/main_test.go', 'test'],
    ['src/app.test.ts', 'test'],
    ['src/app.spec.tsx', 'test'],
    ['pkg/test_util.py', 'test'],
    ['tests/fixtures/data.json', 'test'],
    ['src/__tests__/a.js', 'test'],
    // 2. infra
    ['Dockerfile', 'infra'],
    ['build.Dockerfile', 'infra'],
    ['Dockerfile.dev', 'infra'],
    ['docker-compose.yml', 'infra'],
    ['Makefile', 'infra'],
    ['.github/workflows/ci.yml', 'infra'],
    ['infra/main.tf', 'infra'],
    ['deploy/values.yaml', 'infra'],
    // 3. interface
    ['api/user.proto', 'interface'],
    ['openapi.yaml', 'interface'],
    ['schema/query.graphql', 'interface'],
    // 4. data
    ['db/schema.sql', 'data'],
    ['migrations/0001_init.go', 'data'],
    // 5. docs
    ['README.md', 'docs'],
    ['docs/guide/intro.go', 'docs'],
    ['LICENSE', 'docs'],
    ['notes.txt', 'docs'],
    // 6. config
    ['config/app.yaml', 'config'],
    ['tsconfig.json', 'config'],
    ['.gitignore', 'config'],
    ['Cargo.toml', 'config'],
    // 7. code
    ['cmd/api/main.go', 'code'],
    ['src/index.tsx', 'code'],
    ['lib/a.rs', 'code'],
    // 8. other
    ['assets/logo.png', 'other'],
    ['fonts/a.woff2', 'other'],
  ];

  it.each(cases)('%s -> %s', (path, group) => {
    expect(classify(path)).toBe(group);
  });

  it('applies overrides before the built-in table', () => {
    const overrides = [{ pattern: 'scripts/**', group: 'infra' as const }, { pattern: '*.md', group: 'ignore' as const }];
    expect(classify('scripts/release/run.py', overrides)).toBe('infra');
    expect(classify('README.md', overrides)).toBe('ignore');
    expect(classify('docs/a.md', overrides)).toBe('docs'); // `*` does not cross a slash
  });

  it('knows the language behind an extension', () => {
    expect(languageOf('a/b/main.go')).toBe('Go');
    expect(languageOf('a/x.tsx')).toBe('TypeScript');
    expect(languageOf('logo.png')).toBeNull();
  });

  it('pairs test files with the file they test', () => {
    expect(testedSourceCandidates('pkg/foo_test.go')).toEqual(['pkg/foo.go']);
    expect(testedSourceCandidates('pkg/test_foo.py')).toEqual(['pkg/foo.py']);
    expect(testedSourceCandidates('src/a.test.ts')).toContain('src/a.ts');
    expect(testedSourceCandidates('src/a.spec.js')[0]).toBe('src/a.js');
    expect(testedSourceCandidates('src/a.ts')).toEqual([]);
  });
});
