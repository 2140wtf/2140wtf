import { describe, expect, it } from 'vitest';
import { getListingPriceState, formatBuyAmount, listingPriceInSats } from '@/lib/marketplace';
import type { Nip99Listing } from '@/lib/nip99';

function makeListing(price: { value: number; currency: string } | undefined | null): Nip99Listing {
  return {
    id: 'test',
    eventId: '1',
    pubkey: '00',
    dTag: 'test',
    title: 'Test',
    summary: '',
    content: '',
    price,
    images: [],
    categories: [],
    paymentMethods: [],
    status: 'active',
    shippingOptionRefs: [],
    createdAt: 0,
    publishedAt: 0,
    event: { id: '1', pubkey: '00', kind: 30402, tags: [], content: '', created_at: 0, sig: '' },
  } as Nip99Listing;
}

describe('getListingPriceState', () => {
  it('returns no-price when price is missing', () => {
    expect(getListingPriceState(makeListing(undefined), 100_000)).toEqual({ kind: 'no-price' });
    expect(getListingPriceState(makeListing(null), 100_000)).toEqual({ kind: 'no-price' });
  });

  it('rejects non-positive and non-finite prices', () => {
    expect(getListingPriceState(makeListing({ value: 0, currency: 'USD' }), 100_000).kind).toBe('unsupported');
    expect(getListingPriceState(makeListing({ value: -5, currency: 'USD' }), 100_000).kind).toBe('unsupported');
    expect(getListingPriceState(makeListing({ value: NaN, currency: 'USD' }), 100_000).kind).toBe('unsupported');
    // Round 30: Infinity passed the old !Number.isFinite gate is false —
    // the old code only NaN-checked, so Infinity reached conversions.
    expect(getListingPriceState(makeListing({ value: Infinity, currency: 'USD' }), 100_000).kind).toBe('unsupported');
  });

  it('returns ready for sats prices even without a BTC rate (round 30)', () => {
    // Round 30: sats/btc are intrinsically denominated — they previously
    // required the BTC rate and were stuck on "Loading price…" whenever the
    // rate API was down, making every sats listing unorderable.
    expect(getListingPriceState(makeListing({ value: 1000, currency: 'sats' }), undefined)).toEqual({
      kind: 'ready',
      amountSats: 1000,
      initialAmountSats: 1000,
    });
    expect(getListingPriceState(makeListing({ value: 0.001, currency: 'btc' }), undefined)).toEqual({
      kind: 'ready',
      amountSats: 100_000,
      initialAmountSats: 100_000,
    });
  });

  it('still returns loading for fiat prices without a BTC rate', () => {
    expect(getListingPriceState(makeListing({ value: 50, currency: 'usd' }), undefined).kind).toBe('loading');
  });

  it('rejects prices above the order ceiling (round 30)', () => {
    expect(getListingPriceState(makeListing({ value: 3e15, currency: 'sats' }), 100_000).kind).toBe('unsupported');
  });

  it('rejects a broken BTC rate for fiat conversion (round 30)', () => {
    expect(getListingPriceState(makeListing({ value: 50, currency: 'usd' }), 0).kind).toBe('loading');
    expect(getListingPriceState(makeListing({ value: 50, currency: 'usd' }), -5).kind).toBe('loading');
    expect(getListingPriceState(makeListing({ value: 50, currency: 'usd' }), NaN).kind).toBe('loading');
  });

  it('converts sats to ready state', () => {
    const state = getListingPriceState(makeListing({ value: 100_000, currency: 'sats' }), 100_000);
    expect(state).toEqual({ kind: 'ready', amountSats: 100_000, initialAmountSats: 100_000 });
  });

  it('converts BTC to sats', () => {
    const state = getListingPriceState(makeListing({ value: 0.001, currency: 'btc' }), 100_000);
    expect(state).toEqual({ kind: 'ready', amountSats: 100_000, initialAmountSats: 100_000 });
  });

  it('converts USD to sats', () => {
    const state = getListingPriceState(makeListing({ value: 50, currency: 'usd' }), 100_000);
    expect(state).toEqual({ kind: 'ready', amountSats: 50_000, initialAmountSats: 50_000 });
  });

  it('converts supported fiat currencies to sats', () => {
    expect(getListingPriceState(makeListing({ value: 10, currency: 'eur' }), 100_000)).toEqual({
      kind: 'ready',
      amountSats: 10_000,
      initialAmountSats: 10_000,
    });
  });

  it('rejects BTC amounts that round to zero sats', () => {
    expect(getListingPriceState(makeListing({ value: 1e-12, currency: 'btc' }), 100_000).kind).toBe('unsupported');
  });

  it('is case-insensitive for currency', () => {
    const state = getListingPriceState(makeListing({ value: 100_000, currency: 'SATS' }), 100_000);
    expect(state).toEqual({ kind: 'ready', amountSats: 100_000, initialAmountSats: 100_000 });
  });
});

describe('formatBuyAmount', () => {
  it('formats ready sats amount', () => {
    const listing = makeListing({ value: 100_000, currency: 'sats' });
    expect(formatBuyAmount(listing, 100_000)).toContain('100,000');
  });

  it('formats a converted fiat price in sats', () => {
    const listing = makeListing({ value: 10, currency: 'eur' });
    expect(formatBuyAmount(listing, 100_000)).toContain('10,000');
  });

  it('falls back to price on request when price is null', () => {
    const listing = makeListing(null);
    expect(formatBuyAmount(listing, 100_000)).toBe('Price on request');
  });
});

describe('listingPriceInSats', () => {
  it('converts every supported fiat currency with its own rate', () => {
    const rates = { usd: 100_000, eur: 90_000, gbp: 80_000, ars: 100 };
    expect(listingPriceInSats({ value: 100, currency: 'USD' }, rates)).toBeCloseTo(100_000);
    expect(listingPriceInSats({ value: 90, currency: 'eur' }, rates)).toBeCloseTo(100_000);
    expect(listingPriceInSats({ value: 80, currency: 'GBP' }, rates)).toBeCloseTo(100_000);
    expect(listingPriceInSats({ value: 0.1, currency: 'ars' }, rates)).toBeCloseTo(100_000);
  });

  it('handles intrinsically denominated prices without a rate', () => {
    expect(listingPriceInSats({ value: 1234, currency: 'sats' }, {})).toBe(1234);
    expect(listingPriceInSats({ value: 0.00001234, currency: 'btc' }, {})).toBeCloseTo(1234);
  });

  it('returns undefined (sorts last) when the fiat rate is missing', () => {
    expect(listingPriceInSats({ value: 100, currency: 'gbp' }, { usd: 100_000 })).toBeUndefined();
    // A broken rate must not be treated as zero sats.
    expect(listingPriceInSats({ value: 100, currency: 'usd' }, { usd: 0 })).toBeUndefined();
    expect(listingPriceInSats({ value: 100, currency: 'usd' }, { usd: NaN })).toBeUndefined();
  });
});
