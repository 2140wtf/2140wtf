import { describe, expect, it } from 'vitest';

import {
  defaultMarketEndDay,
  formatMarketEndUtc,
  marketEndDateValue,
  marketEndOfDayUtc,
  parseMarketEndDay,
  toMarketEndSeconds,
} from './marketEnd';

describe('market end-of-day rule (UTC, inclusive)', () => {
  it('ends at the last second of the selected day', () => {
    expect(marketEndOfDayUtc('2026-12-14')).toBe(
      Math.floor(Date.UTC(2026, 11, 14, 23, 59, 59) / 1000),
    );
    expect(marketEndOfDayUtc('2026-12-31')).toBe(
      Math.floor(Date.UTC(2026, 11, 31, 23, 59, 59) / 1000),
    );
  });

  it('handles leap days and rejects impossible days', () => {
    expect(parseMarketEndDay('2028-02-29')).toBeInstanceOf(Date);
    expect(marketEndOfDayUtc('2028-02-29')).toBe(
      Math.floor(Date.UTC(2028, 1, 29, 23, 59, 59) / 1000),
    );
    expect(marketEndOfDayUtc('2027-02-29')).toBeUndefined();
    expect(marketEndOfDayUtc('2026-13-01')).toBeUndefined();
    expect(marketEndOfDayUtc('not-a-date')).toBeUndefined();
  });

  it('round-trips an end timestamp to its UTC date and label', () => {
    const end = marketEndOfDayUtc('2026-12-14')!;
    expect(marketEndDateValue(end)).toBe('2026-12-14');
    expect(formatMarketEndUtc(end)).toBe('Dec 14, 2026, 23:59:59 UTC');
    expect(formatMarketEndUtc(0)).toBe('No end date');
  });

  it('defaults to exactly 30 UTC days ahead', () => {
    const now = Date.UTC(2026, 11, 5, 18, 30, 0);
    expect(defaultMarketEndDay(30, now)).toBe('2027-01-04');
  });
});

describe('toMarketEndSeconds', () => {
  it('keeps seconds and converts milliseconds', () => {
    expect(toMarketEndSeconds(1_800_000_000)).toBe(1_800_000_000);
    expect(toMarketEndSeconds(1_800_000_000_123)).toBe(1_800_000_000);
  });

  it('treats missing, zero, and invalid values as no end date', () => {
    expect(toMarketEndSeconds(0)).toBe(0);
    expect(toMarketEndSeconds(null)).toBe(0);
    expect(toMarketEndSeconds(undefined)).toBe(0);
    expect(toMarketEndSeconds(Number.NaN)).toBe(0);
    expect(toMarketEndSeconds(-5)).toBe(0);
  });
});
