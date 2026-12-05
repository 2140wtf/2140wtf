import { describe, expect, it } from 'vitest';

import { buildSmjHistory } from './useBaoSmjHistory';

const OUTCOMES = [
  { id: 'opt0', label: 'YES' },
  { id: 'opt1', label: 'NO' },
];

describe('buildSmjHistory', () => {
  it('maps API option ids to display labels (opt1 -> NO)', () => {
    const history = buildSmjHistory(
      [{ outcome_id: 'opt1', amount_sats: 2_140, created_at: 100 }],
      OUTCOMES,
    );

    expect(history.yes).toEqual([{ time: 100, price: 0 }]);
    expect(history.no).toEqual([{ time: 100, price: 1 }]);
  });

  it('accumulates the pool over time for each outcome', () => {
    const history = buildSmjHistory(
      [
        { outcome_id: 'opt0', amount_sats: 100, created_at: 10 },
        { outcome_id: 'opt1', amount_sats: 100, created_at: 20 },
        { outcome_id: 'opt0', amount_sats: 200, created_at: 30 },
      ],
      OUTCOMES,
    );

    expect(history.yes).toEqual([
      { time: 10, price: 1 },
      { time: 20, price: 0.5 },
      { time: 30, price: 0.75 },
    ]);
    expect(history.no).toEqual([
      { time: 10, price: 0 },
      { time: 20, price: 0.5 },
      { time: 30, price: 0.25 },
    ]);
  });

  it('maps opt0/opt1 bets when the market outcomes are YES/NO', () => {
    const history = buildSmjHistory(
      [
        { outcome_id: 'opt0', amount_sats: 100, created_at: 10 },
        { outcome_id: 'opt1', amount_sats: 100, created_at: 20 },
      ],
      [
        { id: 'YES', label: 'YES' },
        { id: 'NO', label: 'NO' },
      ],
    );

    expect(history.yes).toEqual([
      { time: 10, price: 1 },
      { time: 20, price: 0.5 },
    ]);
    expect(history.no).toEqual([
      { time: 10, price: 0 },
      { time: 20, price: 0.5 },
    ]);
  });

  it('ignores unknown ids, non-positive amounts and invalid timestamps', () => {
    const history = buildSmjHistory(
      [
        { outcome_id: 'opt2', amount_sats: 100, created_at: 10 },
        { outcome_id: 'opt0', amount_sats: 0, created_at: 20 },
        { outcome_id: 'opt0', amount_sats: 100, created_at: Number.NaN },
        { outcome_id: 'opt0', amount_sats: 100, created_at: 40 },
      ],
      OUTCOMES,
    );

    expect(history.yes).toEqual([{ time: 40, price: 1 }]);
  });

  it('returns empty without at least two outcomes', () => {
    expect(buildSmjHistory([], [{ id: 'opt0', label: 'YES' }])).toEqual({});
  });
});
