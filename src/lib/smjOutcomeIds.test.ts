import { describe, expect, it } from 'vitest';

import { buildSmjOutcomeIndex, resolveSmjOutcomeIndex } from './smjOutcomeIds';

describe('smjOutcomeIds', () => {
  it('maps positional opt0/opt1 bets onto YES/NO outcomes', () => {
    const index = buildSmjOutcomeIndex([
      { id: 'YES', label: 'YES' },
      { id: 'NO', label: 'NO' },
    ]);

    expect(resolveSmjOutcomeIndex(index, 'opt0')).toBe(0);
    expect(resolveSmjOutcomeIndex(index, 'opt1')).toBe(1);
    expect(resolveSmjOutcomeIndex(index, 'yes')).toBe(0);
    expect(resolveSmjOutcomeIndex(index, 'NO')).toBe(1);
  });

  it('prefers a real outcome id over a positional alias', () => {
    const index = buildSmjOutcomeIndex([
      { id: 'opt1', label: 'A' },
      { id: 'opt0', label: 'B' },
    ]);

    expect(resolveSmjOutcomeIndex(index, 'opt1')).toBe(0);
    expect(resolveSmjOutcomeIndex(index, 'opt0')).toBe(1);
  });

  it('ignores blank and unknown ids', () => {
    const index = buildSmjOutcomeIndex([{ id: 'YES', label: 'YES' }]);
    expect(resolveSmjOutcomeIndex(index, '')).toBeUndefined();
    expect(resolveSmjOutcomeIndex(index, 'opt9')).toBeUndefined();
    expect(resolveSmjOutcomeIndex(index, undefined)).toBeUndefined();
  });
});
