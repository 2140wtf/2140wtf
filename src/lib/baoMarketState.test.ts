import { describe, expect, it } from 'vitest';

import {
  isClosedMarketState,
  isMarketListed,
  isMarketOpen,
  marketStatusLabel,
} from './baoMarketState';
import type { BaoMarket } from './baoMarketParser';

const NOW = 1_800_000_000;

const outcomes: BaoMarket['outcomes'] = [
  { id: 'opt0', label: 'YES', probability: 0.6 },
  { id: 'opt1', label: 'NO', probability: 0.4 },
];

describe('isMarketOpen', () => {
  it('accepts active markets with no deadline or a future deadline', () => {
    expect(isMarketOpen({ state: 'active', endTime: 0 }, NOW)).toBe(true);
    expect(isMarketOpen({ state: 'active', endTime: NOW + 60 }, NOW)).toBe(true);
  });

  it('rejects active rows whose deadline has passed', () => {
    expect(isMarketOpen({ state: 'active', endTime: NOW - 1 }, NOW)).toBe(false);
  });

  it('rejects every non-active status', () => {
    for (const state of ['resolved', 'expired', 'ended', 'pending', 'cancelled', 'rejected_quality']) {
      expect(isMarketOpen({ state, endTime: 0 }, NOW)).toBe(false);
    }
  });
});

describe('isMarketListed', () => {
  it('lists only open markets when "Show resolved" is off', () => {
    expect(isMarketListed({ state: 'active', endTime: NOW + 60 }, false, NOW)).toBe(true);
    expect(isMarketListed({ state: 'resolved', endTime: NOW - 60 }, false, NOW)).toBe(false);
    expect(isMarketListed({ state: 'active', endTime: NOW - 1 }, false, NOW)).toBe(false);
  });

  it('adds resolved/expired markets when "Show resolved" is on', () => {
    expect(isMarketListed({ state: 'resolved', endTime: NOW - 60 }, true, NOW)).toBe(true);
    expect(isMarketListed({ state: 'expired', endTime: NOW - 60 }, true, NOW)).toBe(true);
    expect(isMarketListed({ state: 'ended', endTime: NOW - 60 }, true, NOW)).toBe(true);
  });

  it('never lists pending, cancelled or rejected markets, even with the toggle on', () => {
    for (const state of ['pending', 'cancelled', 'rejected_quality']) {
      expect(isMarketListed({ state, endTime: 0 }, true, NOW)).toBe(false);
    }
  });
});

describe('marketStatusLabel', () => {
  it('resolves the winning outcome id to its display label', () => {
    expect(
      marketStatusLabel({ state: 'resolved', resolution: 'opt1', outcomes }),
    ).toBe('Resolved: NO');
  });

  it('accepts a resolution that is already the display label', () => {
    expect(
      marketStatusLabel({ state: 'resolved', resolution: 'YES', outcomes }),
    ).toBe('Resolved: YES');
  });

  it('falls back to "Resolved" when the winning outcome is unknown', () => {
    expect(
      marketStatusLabel({ state: 'resolved', resolution: null, outcomes }),
    ).toBe('Resolved');
  });

  it('labels closed and invalid states without implying they are tradable', () => {
    expect(marketStatusLabel({ state: 'expired', resolution: null, outcomes })).toBe('Ended');
    expect(marketStatusLabel({ state: 'cancelled', resolution: null, outcomes })).toBe('Cancelled');
    expect(marketStatusLabel({ state: 'rejected_quality', resolution: null, outcomes })).toBe('Rejected');
  });
});

describe('isClosedMarketState', () => {
  it('is case and whitespace insensitive', () => {
    expect(isClosedMarketState(' Resolved ')).toBe(true);
    expect(isClosedMarketState('ACTIVE')).toBe(false);
    expect(isClosedMarketState(undefined)).toBe(false);
  });
});
