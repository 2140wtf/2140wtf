import { describe, expect, it } from 'vitest';

import { baoMarketWebUrl, baoNetworkEndpoints } from './baoNetwork';

describe('baoNetworkEndpoints', () => {
  it('uses the canonical relay.bao.markets host for the demo relay', () => {
    expect(baoNetworkEndpoints('demo').relay).toBe('wss://relay.bao.markets');
  });

  it('keeps the demo REST API on relay.bao.network', () => {
    expect(baoNetworkEndpoints('demo').api).toBe('https://relay.bao.network/bao-api/v1');
    expect(baoNetworkEndpoints('demo').fundApi).toBe('https://relay.bao.network/bao-api');
  });
});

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
