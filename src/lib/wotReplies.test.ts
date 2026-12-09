import { describe, expect, it } from 'vitest';

import {
  isTrustedByRank,
  isTrustedBySources,
  isWithinLocalWot,
  partitionFlatByTrust,
} from './wotReplies';

const TRUSTED = 'a'.repeat(64);
const SPAMMER = 'b'.repeat(64);
const FOLLOW = 'c'.repeat(64);

const RANKS = new Map<string, number>([
  [TRUSTED, 80],
  [SPAMMER, 0],
]);

const THRESHOLD = 40;

describe('isTrustedByRank', () => {
  it('passes authors at or above the threshold', () => {
    expect(isTrustedByRank(TRUSTED, RANKS, THRESHOLD)).toBe(true);
  });

  it('rejects authors below the threshold', () => {
    expect(isTrustedByRank(SPAMMER, RANKS, THRESHOLD)).toBe(false);
  });

  it('counts an author with no assertion as rank 0', () => {
    expect(isTrustedByRank('d'.repeat(64), RANKS, THRESHOLD)).toBe(false);
  });

  it('always passes an exempt pubkey (self, follows, thread root)', () => {
    expect(isTrustedByRank(FOLLOW, RANKS, THRESHOLD, new Set([FOLLOW]))).toBe(true);
  });

  it('fails open while ranks are not loaded', () => {
    expect(isTrustedByRank(SPAMMER, undefined, THRESHOLD)).toBeUndefined();
  });

  it('fails open when the threshold is off', () => {
    expect(isTrustedByRank(SPAMMER, RANKS, 0)).toBeUndefined();
  });
});

describe('isWithinLocalWot', () => {
  it('trusts the viewer, follows and follows-of-follows', () => {
    expect(isWithinLocalWot(0)).toBe(true);
    expect(isWithinLocalWot(1)).toBe(true);
    expect(isWithinLocalWot(2)).toBe(true);
  });

  it('rejects deeper or unreachable authors', () => {
    expect(isWithinLocalWot(3)).toBe(false);
    expect(isWithinLocalWot(null)).toBe(false);
    expect(isWithinLocalWot(undefined)).toBe(false);
  });
});

describe('isTrustedBySources', () => {
  const base = {
    ranks: RANKS,
    threshold: THRESHOLD,
    localResolved: true,
    localComplete: true,
  };

  it('lets the local graph override a high global rank', () => {
    // A provider can score a bought-follower account 88/100; that is not
    // trust when the account is nowhere in the viewer's two-hop graph.
    expect(isTrustedBySources({ ...base, pubkey: TRUSTED, distance: null })).toBe(false);
  });

  it('falls back to the global rank when the local graph is unavailable', () => {
    expect(
      isTrustedBySources({
        pubkey: TRUSTED,
        ranks: RANKS,
        threshold: THRESHOLD,
        distance: null,
        localResolved: false,
        localComplete: false,
      }),
    ).toBe(true);
  });

  it('fails open for an unreachable author on a partial graph', () => {
    expect(
      isTrustedBySources({
        ...base,
        localComplete: false,
        pubkey: SPAMMER,
        distance: null,
      }),
    ).toBeUndefined();
    // A reachable author is still trusted on a partial graph.
    expect(
      isTrustedBySources({
        ...base,
        localComplete: false,
        pubkey: 'e'.repeat(64),
        distance: 2,
      }),
    ).toBe(true);
  });

  it('passes a follow-of-a-follow from the local graph with no ranks at all', () => {
    expect(
      isTrustedBySources({
        pubkey: 'e'.repeat(64),
        ranks: new Map(),
        threshold: THRESHOLD,
        distance: 2,
        localResolved: true,
        localComplete: true,
      }),
    ).toBe(true);
  });

  it('rejects an unreachable author once one source has data', () => {
    expect(
      isTrustedBySources({ ...base, pubkey: SPAMMER, distance: null }),
    ).toBe(false);
  });

  it('rejects an unranked author when only the rank source has data', () => {
    expect(
      isTrustedBySources({
        pubkey: 'f'.repeat(64),
        ranks: RANKS,
        threshold: THRESHOLD,
        distance: null,
        localResolved: false,
        localComplete: false,
      }),
    ).toBe(false);
  });

  it('fails open only when neither source has data', () => {
    expect(
      isTrustedBySources({
        pubkey: SPAMMER,
        ranks: new Map(),
        threshold: THRESHOLD,
        distance: null,
        localResolved: false,
        localComplete: false,
      }),
    ).toBeUndefined();
  });

  it('always passes an exempt author', () => {
    expect(
      isTrustedBySources({
        pubkey: FOLLOW,
        ranks: new Map(),
        threshold: THRESHOLD,
        exempt: new Set([FOLLOW]),
        distance: null,
        localResolved: false,
        localComplete: false,
      }),
    ).toBe(true);
  });
});

describe('partitionFlatByTrust', () => {
  const items = [{ author: TRUSTED }, { author: SPAMMER }, { author: FOLLOW }];

  it('hides only untrusted authors', () => {
    const { visible, hidden } = partitionFlatByTrust(
      items,
      (item) => item.author,
      (pubkey) => isTrustedByRank(pubkey, RANKS, THRESHOLD, new Set([FOLLOW])),
    );
    expect(visible).toEqual([{ author: TRUSTED }, { author: FOLLOW }]);
    expect(hidden).toEqual([{ author: SPAMMER }]);
  });

  it('fails open when verdicts are unavailable', () => {
    const { visible, hidden } = partitionFlatByTrust(
      items,
      (item) => item.author,
      () => undefined,
    );
    expect(visible).toEqual(items);
    expect(hidden).toEqual([]);
  });
});
