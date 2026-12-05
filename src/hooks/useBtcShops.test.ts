import { afterEach, describe, expect, it, vi } from 'vitest';

import { BTC_MAP_DATA_UNAVAILABLE, loadStaticData } from './useBtcShops';

function response(body: string, contentType: string): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

describe('loadStaticData', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects an HTML SPA fallback instead of leaking a JSON parse error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response('<!doctype html><html></html>', 'text/html; charset=utf-8')),
    );

    await expect(loadStaticData()).rejects.toThrow(BTC_MAP_DATA_UNAVAILABLE);
  });

  it('rejects malformed JSON with the generic unavailable message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('{not json', 'application/json')));

    await expect(loadStaticData()).rejects.toThrow(BTC_MAP_DATA_UNAVAILABLE);
  });

  it('accepts a valid JSON array', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('[]', 'application/json')));

    await expect(loadStaticData()).resolves.toEqual([]);
  });
});
