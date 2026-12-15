import { describe, expect, it } from 'vitest';
import { NameIndex, folderWords, nameWords } from '../src/host.ts';
import { testedSourceCandidates } from '../src/classify.ts';

describe('nameWords', () => {
  it('keeps what a name is about and drops what kind of file it is', () => {
    expect(nameWords('docs/specs/2026-11-27-coin-flags-review.md')).toEqual(['coin', 'flag']);
    expect(nameWords('tests/integration/merchant_profile_test.go')).toEqual(['merchant', 'profile']);
    expect(nameWords('src/UserProfileCard.test.tsx')).toEqual(['user', 'profile', 'card']);
    expect(nameWords('docs/README.md')).toEqual([]);
    expect(nameWords('docs/adr-0005-v2.md')).toEqual([]);
  });

  it('reads plurals as the singular, but leaves short words and double s alone', () => {
    expect(nameWords('internal/fees.go')).toEqual(['fee']);
    expect(nameWords('pkg/address_class.go')).toEqual(['address', 'class']);
    expect(nameWords('pkg/bus.go')).toEqual(['bus']);
  });

  it('takes the topic from the folder when asked', () => {
    expect(folderWords('docs/specs/2026-12-03-merchant-approval-rules-model/ok.cfg')).toEqual(['merchant', 'approval', 'rule']);
    expect(folderWords('README.md')).toEqual([]);
  });
});

describe('NameIndex', () => {
  const paths = [
    'internal/usecases/coin_flags.go',       // 0
    'internal/usecases/merchant.go',         // 1
    'internal/usecases/merchant_profile.go', // 2
    'internal/repositories/merchant_profile.go', // 3
    'internal/ledger/ledger.go',             // 4
    'internal/ledger/ledger_entry.go',       // 5
    'docs/ledger.md',                        // 6: not a source file
  ];
  const index = new NameIndex(paths, (i) => i !== 6);

  it('pairs on two shared words', () => {
    expect(index.match(nameWords('docs/2026-11-27-coin-flags-review.md'))).toEqual([0]);
    expect(index.match(nameWords('tests/merchant_profile_test.go'))).toEqual([2, 3]);
  });

  it('pairs on one word only when it is the whole name on both sides', () => {
    expect(index.match(nameWords('docs/ledger.md'))).toEqual([4]);
    expect(index.match(nameWords('docs/merchant-onboarding.md'))).toEqual([]); // merchant.go shares one word of two
    expect(index.match(nameWords('docs/architecture.md'))).toEqual([]);
  });

  it('prefers the file with fewer words of its own left over', () => {
    const more = new NameIndex(['a/merchant_profile_cache.go', 'a/merchant_profile.go'], () => true);
    expect(more.match(['merchant', 'profile'])).toEqual([1, 0]);
  });

  it('finds neighbours on one shared word, the rarer word first', () => {
    // "merchant" is in three names, "ledger" in two, "coin" in one
    expect(index.near(['merchant', 'coin'])[0]).toBe(0);
    expect(index.near(['merchant', 'ledger']).slice(0, 2)).toEqual([4, 5]);
    expect(index.near(['merchant'])).toEqual([1, 2, 3]);
    expect(index.near(['architecture'])).toEqual([]);
  });

  it('never returns what was not indexed as a source file', () => {
    expect(index.match(['ledger'])).not.toContain(6);
    expect(index.match([])).toEqual([]);
  });
});

describe('testedSourceCandidates', () => {
  it('falls back word by word for a test named after one case', () => {
    expect(testedSourceCandidates('a/deposit_poller_integration_test.go')).toEqual([
      'a/deposit_poller_integration.go', 'a/deposit_poller.go', 'a/deposit.go',
    ]);
    expect(testedSourceCandidates('src/cart.checkout.spec.ts').filter((p) => p.endsWith('.ts'))).toEqual([
      'src/cart.checkout.ts', 'src/cart.ts',
    ]);
  });
});
