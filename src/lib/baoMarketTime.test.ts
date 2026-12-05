import { describe, expect, it } from 'vitest';

import { formatTimeLeft } from './baoMarketTime';

const NOW = 1_800_000_000;

describe('formatTimeLeft', () => {
  it('treats a market without a deadline as open', () => {
    expect(formatTimeLeft(0, NOW)).toBe('Open');
  });

  it('marks a passed deadline as ending', () => {
    expect(formatTimeLeft(NOW - 1, NOW)).toBe('Ending');
  });

  it('shows whole days above one day', () => {
    expect(formatTimeLeft(NOW + 3 * 86_400 + 120, NOW)).toBe('3d left');
  });

  it('shows hours below a day', () => {
    expect(formatTimeLeft(NOW + 5 * 3_600, NOW)).toBe('5h left');
  });

  it('shows minutes below an hour', () => {
    expect(formatTimeLeft(NOW + 12 * 60, NOW)).toBe('12m left');
  });

  it('never shows zero minutes', () => {
    expect(formatTimeLeft(NOW + 10, NOW)).toBe('1m left');
  });
});
