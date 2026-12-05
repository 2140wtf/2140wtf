import { describe, expect, it } from 'vitest';

import {
  buildSmjOutcomeIndex,
  formatSmjOutcomeFallback,
  resolveSmjOutcomeIndex,
  resolveSmjOutcomeLabel,
  tryResolveSmjOutcomeLabel,
} from './smjOutcomeIds';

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

  it('resolves display labels through the market outcomes by index', () => {
    expect(
      resolveSmjOutcomeLabel(
        [
          { id: 'YES', label: 'YES' },
          { id: 'NO', label: 'NO' },
        ],
        'opt1',
      ),
    ).toBe('NO');

    // Never assume opt0 means YES: categorical markets use the same ids.
    expect(
      resolveSmjOutcomeLabel(
        [
          { id: 'opt0', label: 'Under 10%' },
          { id: 'opt1', label: '10%-20%' },
        ],
        'opt1',
      ),
    ).toBe('10%-20%');
  });

  it('falls back to a clearly-labelled option when the market is unresolved', () => {
    expect(resolveSmjOutcomeLabel(undefined, 'opt0')).toBe('Option 1');
    expect(resolveSmjOutcomeLabel([], 'opt1')).toBe('Option 2');
    // Id not present in the fetched outcomes is the same kind of unknown.
    expect(
      resolveSmjOutcomeLabel([{ id: 'YES', label: 'YES' }], 'opt7'),
    ).toBe('Option 8');
  });

  it('falls back to the raw id for non-positional unknown ids', () => {
    expect(formatSmjOutcomeFallback('mystery-side')).toBe('mystery-side');
    expect(resolveSmjOutcomeLabel(undefined, 'mystery-side')).toBe('mystery-side');
    expect(resolveSmjOutcomeLabel(undefined, '')).toBe('');
  });

  it('returns null from the strict resolver when the side is unknown', () => {
    const outcomes = [
      { id: 'YES', label: 'YES' },
      { id: 'NO', label: 'NO' },
    ];

    expect(tryResolveSmjOutcomeLabel(outcomes, 'opt1')).toBe('NO');
    expect(tryResolveSmjOutcomeLabel(outcomes, 'opt9')).toBeNull();
    expect(tryResolveSmjOutcomeLabel(undefined, 'opt0')).toBeNull();
    expect(tryResolveSmjOutcomeLabel([], 'opt0')).toBeNull();
  });
});
