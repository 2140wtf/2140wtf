import { describe, expect, it } from 'vitest';

import { baoMarketWebUrl } from './baoNetwork';

describe('baoMarketWebUrl', () => {
  it('links a demo market inside the demo namespace', () => {
    expect(baoMarketWebUrl('mkt-1', 'demo')).toBe('https://bao.markets/demo/market/mkt-1');
  });

  it('links a testnet market inside the testnet namespace', () => {
    expect(baoMarketWebUrl('mkt-1', 'testnet')).toBe('https://bao.markets/testnet/market/mkt-1');
  });

  it('encodes the market id', () => {
    expect(baoMarketWebUrl('a/b', 'testnet')).toBe('https://bao.markets/testnet/market/a%2Fb');
  });
});
