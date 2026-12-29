import { describe, expect, it } from 'vitest';

import {
  apiTradeRail,
  defaultTradeRail,
  expressTradeBlock,
  tradeRailsForMarket,
} from './baoMarketTrade';

describe('tradeRailsForMarket', () => {
  it('offers only the rails the market advertises', () => {
    expect(tradeRailsForMarket(['liquid']).map((r) => r.id)).toEqual(['liquid']);
    expect(tradeRailsForMarket(['l1']).map((r) => r.id)).toEqual(['onchain']);
  });

  it('maps bao.markets rail names onto UI rails', () => {
    expect(tradeRailsForMarket(['htlc', 'cashu', 'l1', 'liquid']).map((r) => r.id)).toEqual([
      'lightning', 'cashu', 'onchain', 'liquid',
    ]);
  });

  it('falls back to every rail when the API sent none (relay-only)', () => {
    expect(tradeRailsForMarket(undefined).length).toBeGreaterThan(1);
    expect(tradeRailsForMarket([]).length).toBeGreaterThan(1);
  });

  it('returns no rails when none of the advertised ones are supported', () => {
    expect(tradeRailsForMarket(['spark', 'fedimint'])).toEqual([]);
  });

  it('offers Liquid only for pooled SMJ and AMM markets', () => {
    expect(tradeRailsForMarket(['htlc', 'spark', 'liquid', 'cashu', 'l1'], 'smj').map((r) => r.id)).toEqual([
      'liquid',
    ]);
    expect(tradeRailsForMarket(['htlc', 'spark', 'liquid', 'cashu', 'l1'], 'amm').map((r) => r.id)).toEqual([
      'liquid',
    ]);
    // The API rejects every non-Liquid rail on pooled markets, even if a
    // stale catalogue row omitted liquid from payment_rails.
    expect(tradeRailsForMarket(undefined, 'smj').map((r) => r.apiRail)).toEqual(['liquid']);
  });
});

describe('rail ids sent to the API', () => {
  it('translates the on-chain chip to the API l1 value', () => {
    expect(apiTradeRail('onchain')).toBe('l1');
    expect(apiTradeRail('lightning')).toBe('lightning');
    expect(apiTradeRail('nope')).toBeUndefined();
  });

  it('defaults to the first advertised rail', () => {
    expect(defaultTradeRail(tradeRailsForMarket(['liquid']))).toBe('liquid');
    expect(defaultTradeRail([])).toBe('');
  });
});

describe('expressTradeBlock', () => {
  it('blocks DLC and bilateral markets on any network', () => {
    expect(expressTradeBlock({ poolModel: 'dlc' }, 'demo')).toMatch(/on-chain/);
    expect(expressTradeBlock({ poolModel: 'bilateral' }, 'testnet')).toMatch(/on-chain/);
  });

  it('blocks one-click trades on Public Testnet', () => {
    expect(expressTradeBlock({ poolModel: 'smj' }, 'testnet')).toMatch(/funded on-chain/);
    expect(expressTradeBlock({ poolModel: 'amm' }, 'testnet')).toMatch(/funded on-chain/);
  });

  it('allows demo SMJ markets', () => {
    expect(expressTradeBlock({ poolModel: 'smj' }, 'demo')).toBeNull();
  });

  it('blocks demo AMM markets that need a per-position escrow this client does not build', () => {
    expect(expressTradeBlock({ poolModel: 'amm' }, 'demo')).toMatch(/escrow/);
    expect(expressTradeBlock({ poolModel: 'amm' }, 'demo')).toMatch(/bao\.markets/);
  });

  it('blocks resolved, cancelled and ended markets even on demo', () => {
    const now = 1_800_000_000;
    for (const state of ['resolved', 'expired', 'ended', 'cancelled', 'rejected_quality']) {
      expect(expressTradeBlock({ poolModel: 'smj', state, endTime: 0 }, 'demo', now)).toMatch(
        /closed|not open|not available/,
      );
    }
  });

  it('blocks an active market whose deadline has passed', () => {
    expect(
      expressTradeBlock({ poolModel: 'amm', state: 'active', endTime: 1_799_999_999 }, 'demo', 1_800_000_000),
    ).toMatch(/ended/);
  });

  it('still allows an active demo SMJ market with a future deadline', () => {
    expect(
      expressTradeBlock({ poolModel: 'smj', state: 'active', endTime: 1_800_000_060 }, 'demo', 1_800_000_000),
    ).toBeNull();
  });
});
