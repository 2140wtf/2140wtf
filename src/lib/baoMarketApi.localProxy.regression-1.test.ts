import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * Regression: ISSUE-001/002 — in local dev/preview neither BAO API host
 * CORS-allows the app origin (demo only reflects `localhost`, testnet reflects
 * neither localhost nor 127.0.0.1). The client must route both networks through
 * the Vite same-origin proxy, otherwise the markets page renders zero cards.
 * Found by /qa on 2026-11-29.
 */
describe('bao markets API base selection on local origins', () => {
  async function resolve(network: 'demo' | 'testnet', hostname: string | undefined, port: string): Promise<string> {
    const mod = (await import('./baoMarketApi')) as typeof import('./baoMarketApi') & {
      resolveBaoApiBase: (n: 'demo' | 'testnet', h: string | undefined, p: string) => string;
    };
    return mod.resolveBaoApiBase(network, hostname, port);
  }

  it('uses the demo proxy from localhost:5173', async () => {
    expect(await resolve('demo', 'localhost', '5173')).toBe('/bao-api-demo/v1');
  });

  it('uses the testnet proxy from localhost and 127.0.0.1 on dev and preview ports', async () => {
    expect(await resolve('testnet', 'localhost', '5173')).toBe('/bao-api-testnet/v1');
    expect(await resolve('testnet', '127.0.0.1', '3500')).toBe('/bao-api-testnet/v1');
  });

  it('uses the public API base for remote origins on both networks', async () => {
    expect(await resolve('demo', '2140.wtf', '443')).toBe('https://relay.bao.network/bao-api/v1');
    expect(await resolve('testnet', '2140.wtf', '443')).toBe('https://api-testnet.bao.markets/v1');
  });

  it('honours the explicit API override on every origin and network', async () => {
    vi.stubEnv('VITE_BAO_FUNDRAISING_API_URL', 'https://custom.example/bao-api');
    expect(await resolve('demo', 'localhost', '5173')).toBe('https://custom.example/bao-api/v1');
    expect(await resolve('testnet', '2140.wtf', '443')).toBe('https://custom.example/bao-api/v1');
  });
});
