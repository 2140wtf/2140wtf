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

  it('allows demo AMM and SMJ markets', () => {
    expect(expressTradeBlock({ poolModel: 'smj' }, 'demo')).toBeNull();
    expect(expressTradeBlock({ poolModel: 'amm' }, 'demo')).toBeNull();
  });
});
