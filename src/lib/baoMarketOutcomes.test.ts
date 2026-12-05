import { describe, expect, it } from 'vitest';

import { orderBinaryOutcomes } from './baoMarketOutcomes';

const yes = { id: 'opt0', label: 'YES', probability: 0.7 };
const no = { id: 'opt1', label: 'NO', probability: 0.3 };

describe('orderBinaryOutcomes', () => {
  it('keeps YES first when the API already orders them that way', () => {
    expect(orderBinaryOutcomes([yes, no])).toEqual([yes, no]);
  });

  it('reorders a reversed binary market so YES is not the NO price', () => {
    expect(orderBinaryOutcomes([no, yes])).toEqual([yes, no]);
  });

  it('matches labels case-insensitively', () => {
    const lowerYes = { ...yes, label: 'yes' };
    const lowerNo = { ...no, label: 'No' };
    expect(orderBinaryOutcomes([lowerNo, lowerYes])).toEqual([lowerYes, lowerNo]);
  });

  it('falls back to positional order for non-YES/NO binary labels', () => {
    const up = { id: 'up', label: 'Up', probability: 0.5 };
    const down = { id: 'down', label: 'Down', probability: 0.5 };
    expect(orderBinaryOutcomes([down, up])).toEqual([down, up]);
  });

  it('returns undefined for non-binary markets', () => {
    expect(orderBinaryOutcomes([yes])).toEqual([undefined, undefined]);
    expect(orderBinaryOutcomes([yes, no, { id: 'x', label: 'X', probability: 0 }])).toEqual([
      undefined,
      undefined,
    ]);
  });
});
