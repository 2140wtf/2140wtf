import { describe, expect, it } from 'vitest';

import { timeAgo, timeUntil } from './timeAgo';

// Mid-year noon UTC so local-time rendering never crosses a month boundary.
const NOW = Math.floor(Date.UTC(2026, 5, 15, 12, 0, 0) / 1000);

describe('timeAgo', () => {
  it('formats recent past timestamps', () => {
    expect(timeAgo(NOW - 30, NOW)).toBe('30s');
    expect(timeAgo(NOW - 5 * 60, NOW)).toBe('5m');
    expect(timeAgo(NOW - 3 * 3600, NOW)).toBe('3h');
    expect(timeAgo(NOW - 2 * 86400, NOW)).toBe('2d');
    expect(timeAgo(NOW - 2 * 604800, NOW)).toBe('2w');
  });

  it('never renders a negative duration for a future timestamp', () => {
    const label = timeAgo(NOW + 3600, NOW);
    expect(label).toBe('in 1h');
    expect(label.startsWith('-')).toBe(false);
  });

  it('includes the year for dates outside the current year', () => {
    const old = Math.floor(Date.UTC(2024, 2, 10, 12, 0, 0) / 1000);
    expect(timeAgo(old, NOW)).toMatch(/^Mar \d{1,2}, 2024$/);
  });

  it('omits the year for older dates still inside the current year', () => {
    const old = Math.floor(Date.UTC(2026, 2, 10, 12, 0, 0) / 1000);
    expect(timeAgo(old, NOW)).toMatch(/^Mar \d{1,2}$/);
  });
});

describe('timeUntil', () => {
  it('formats a future timestamp as a duration', () => {
    expect(timeUntil(NOW + 45, NOW)).toBe('45s');
    expect(timeUntil(NOW + 12 * 60, NOW)).toBe('12m');
    expect(timeUntil(NOW + 3 * 3600, NOW)).toBe('3h');
    expect(timeUntil(NOW + 5 * 86400, NOW)).toBe('5d');
    expect(timeUntil(NOW + 2 * 604800, NOW)).toBe('2w');
  });

  it('returns "now" once the deadline has passed', () => {
    expect(timeUntil(NOW, NOW)).toBe('now');
    expect(timeUntil(NOW - 90, NOW)).toBe('now');
  });
});
