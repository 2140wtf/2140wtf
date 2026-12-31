import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  checkBaoCashuClaimStatus,
  claimBaoCashu,
  claimBaoLiquidDemo,
  clearPendingBaoCashuTokens,
  fetchBaoPositions,
  fetchBaoSmjPositions,
  fetchBaoWalletBalances,
  fetchPendingBaoCashuTokens,
  totalBaoApiBalance,
} from './baoWalletApi';
import type { BaoApiSigner } from './baoApiAuth';

const fakeSigner: BaoApiSigner = {
  signEvent: (event) =>
    Promise.resolve({
      id: 'a'.repeat(64),
      pubkey: 'b'.repeat(64),
      sig: 'c'.repeat(128),
      ...event,
    }),
};

function mockFetchOnce(status: number, body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchBaoWalletBalances', () => {
  it('sends a NIP-98 Authorization header for the balance URL', async () => {
    const spy = mockFetchOnce(200, { data: {} });

    await fetchBaoWalletBalances(fakeSigner);

    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://relay.bao.network/bao-api/v1/wallet/balance');
    const auth = String((init.headers as Record<string, string>).Authorization);
    expect(auth.startsWith('Nostr ')).toBe(true);
    const event = JSON.parse(atob(auth.slice(6)));
    expect(event.kind).toBe(27235);
    expect(event.tags).toContainEqual(['u', url]);
    expect(event.tags).toContainEqual(['method', 'GET']);
  });

  it('rejects a 200 non-JSON response instead of reporting zero balances', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<!doctype html><title>app</title>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    );

    await expect(fetchBaoWalletBalances(fakeSigner)).rejects.toThrow(/expected JSON/);
  });

  it('rejects a 200 JSON body without the data envelope instead of reporting zero balances', async () => {
    for (const body of [{}, { data: null }, { data: [] }, { error: { message: 'proxy fallback' } }]) {
      mockFetchOnce(200, body);
      await expect(fetchBaoWalletBalances(fakeSigner)).rejects.toThrow(/data envelope|malformed JSON/);
    }
  });

  it('rejects a present-but-malformed rail payload instead of zeroing it', async () => {
    mockFetchOnce(200, { data: { lightning: 'not-a-rail' } });
    await expect(fetchBaoWalletBalances(fakeSigner)).rejects.toThrow(/malformed lightning rail/);
  });

  it('accepts a legitimate empty envelope as a zero balance', async () => {
    mockFetchOnce(200, { data: {} });
    await expect(fetchBaoWalletBalances(fakeSigner)).resolves.toEqual({
      lightning: 0,
      ecash: 0,
      cashu: 0,
      spark: 0,
      l1: 0,
      liquid: 0,
      ark: 0,
    });
  });

  it('parses per-rail sats from the response envelope', async () => {
    mockFetchOnce(200, {
      data: {
        lightning: { sats: 2140 },
        ecash: { sats: 0 },
        cashu: { sats: 500 },
        spark: { sats: 42 },
        l1: { sats: 0 },
        liquid: { sats: 100 },
        ark: { sats: 0 },
      },
    });

    const balances = await fetchBaoWalletBalances(fakeSigner);
    expect(balances).toEqual({
      lightning: 2140,
      ecash: 0,
      cashu: 500,
      spark: 42,
      l1: 0,
      liquid: 100,
      ark: 0,
    });
    expect(totalBaoApiBalance(balances)).toBe(2782);
  });

  it('treats missing rails and malformed sats as zero', async () => {
    mockFetchOnce(200, { data: { lightning: { sats: 'not-a-number' }, spark: { sats: -5 } } });

    const balances = await fetchBaoWalletBalances(fakeSigner);
    expect(totalBaoApiBalance(balances)).toBe(0);
  });

  it('throws the API error message on non-OK responses', async () => {
    mockFetchOnce(401, { error: { message: 'unauthorized' } });

    await expect(fetchBaoWalletBalances(fakeSigner)).rejects.toThrow('unauthorized');
  });
});

describe('fetchBaoPositions', () => {
  const position = {
    market_id: 'mk_1',
    outcome_id: 'yes',
    size: 2_140,
    avg_price: 0.42,
    realized_pnl: 0,
    unrealized_pnl: 10,
    updated_at: 1_700_000_000,
  };

  it('parses the positions envelope', async () => {
    mockFetchOnce(200, { data: { positions: [position] } });
    await expect(fetchBaoPositions(fakeSigner)).resolves.toEqual([position]);
  });

  it('accepts legitimate empty envelopes', async () => {
    mockFetchOnce(200, { data: { positions: [] } });
    await expect(fetchBaoPositions(fakeSigner)).resolves.toEqual([]);
    mockFetchOnce(200, { data: {} });
    await expect(fetchBaoPositions(fakeSigner)).resolves.toEqual([]);
  });

  it('rejects a 200 JSON body without the data envelope instead of reporting no positions', async () => {
    for (const body of [{}, { data: null }, { data: [] }]) {
      mockFetchOnce(200, body);
      await expect(fetchBaoPositions(fakeSigner)).rejects.toThrow(/data envelope|malformed JSON/);
    }
  });

  it('rejects a non-array positions field instead of reporting no positions', async () => {
    mockFetchOnce(200, { data: { positions: 'none' } });
    await expect(fetchBaoPositions(fakeSigner)).rejects.toThrow(/malformed positions list/);
  });
});

describe('BAO Cashu claim and collection API', () => {
  it('binds a Cashu claim authorization to the exact request body', async () => {
    const spy = mockFetchOnce(202, {
      data: { status: 'pending', idempotency_key: 'claim-key' },
    });

    await expect(claimBaoCashu(fakeSigner, 2_140, 'claim-key')).resolves.toEqual({
      status: 'pending',
      idempotency_key: 'claim-key',
      claimed_sats: undefined,
      new_balance_sats: undefined,
      txid: undefined,
    });

    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://relay.bao.network/bao-api/v1/wallet/claim');
    expect(init.body).toBe(JSON.stringify({ rail: 'cashu', amount_sats: 2_140, idempotency_key: 'claim-key' }));
    const auth = String((init.headers as Record<string, string>).Authorization);
    const event = JSON.parse(atob(auth.slice(6))) as { tags: string[][] };
    expect(event.tags).toContainEqual(['u', url]);
    expect(event.tags).toContainEqual(['method', 'POST']);
    expect(event.tags.some(([name, value]) => name === 'payload' && value.length === 64)).toBe(true);
  });

  it('parses a completed asynchronous claim status', async () => {
    mockFetchOnce(200, {
      data: {
        status: 'completed',
        idempotency_key: 'claim-key',
        result: { claimed_sats: 2_140, new_balance_sats: 7_040, txid: 'cashu-event' },
      },
    });

    await expect(checkBaoCashuClaimStatus(fakeSigner, 'claim-key')).resolves.toEqual({
      status: 'completed',
      idempotency_key: 'claim-key',
      claimed_sats: 2_140,
      new_balance_sats: 7_040,
      txid: 'cashu-event',
    });
  });

  it('surfaces a failed asynchronous claim instead of polling forever', async () => {
    mockFetchOnce(200, {
      data: { status: 'failed', idempotency_key: 'claim-key', result: { error: 'Mint unavailable' } },
    });

    await expect(checkBaoCashuClaimStatus(fakeSigner, 'claim-key')).rejects.toMatchObject({
      message: 'Mint unavailable',
      code: 'CLAIM_FAILED',
    });
  });

  it('parses a claim completed directly by the POST endpoint', async () => {
    mockFetchOnce(200, {
      data: { idempotency_key: 'claim-key', claimed_sats: 21, new_balance_sats: 42, txid: 'minted-token' },
    });

    await expect(claimBaoCashu(fakeSigner, 21, 'claim-key')).resolves.toEqual({
      status: 'completed',
      idempotency_key: 'claim-key',
      claimed_sats: 21,
      new_balance_sats: 42,
      txid: 'minted-token',
    });
  });

  it('claims demo Liquid using the self-derived address and binds both NIP-98 requests', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: { confidential: 'el1qqconfidential', unconfidential: 'ert1qunconfidential', rail: 'liquid' },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: { status: 'pending', idempotency_key: 'liquid-key' },
      }), { status: 202, headers: { 'Content-Type': 'application/json' } }));

    await expect(claimBaoLiquidDemo(fakeSigner, 2_140, 'liquid-key')).resolves.toEqual({
      status: 'pending',
      idempotency_key: 'liquid-key',
      claimed_sats: undefined,
      new_balance_sats: undefined,
      txid: undefined,
    });

    const [addrUrl, addrInit] = spy.mock.calls[0] as [string, RequestInit];
    expect(addrUrl).toBe('https://relay.bao.network/bao-api/v1/wallet/liquid-address');
    const addrAuth = JSON.parse(atob(String((addrInit.headers as Record<string, string>).Authorization).slice(6))) as { tags: string[][] };
    expect(addrAuth.tags).toContainEqual(['u', addrUrl]);
    expect(addrAuth.tags).toContainEqual(['method', 'GET']);

    const [claimUrl, claimInit] = spy.mock.calls[1] as [string, RequestInit];
    expect(claimUrl).toBe('https://relay.bao.network/bao-api/v1/wallet/claim');
    expect(claimInit.body).toBe(JSON.stringify({
      rail: 'liquid',
      amount_sats: 2_140,
      address: 'el1qqconfidential',
      idempotency_key: 'liquid-key',
    }));
    const claimAuth = JSON.parse(atob(String((claimInit.headers as Record<string, string>).Authorization).slice(6))) as { tags: string[][] };
    expect(claimAuth.tags).toContainEqual(['u', claimUrl]);
    expect(claimAuth.tags).toContainEqual(['method', 'POST']);
    expect(claimAuth.tags.some(([name, value]) => name === 'payload' && value.length === 64)).toBe(true);
  });

  it('rejects a Liquid claim below the 546-sat dust floor before any network call', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await expect(claimBaoLiquidDemo(fakeSigner, 500)).rejects.toThrow(/546/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('normalizes SMJ entry_price into avg_price so My trades shows the entry percentage', async () => {
    mockFetchOnce(200, {
      data: {
        positions: [{
          market_id: 'mkt-1',
          market_title: 'Will it resolve?',
          outcome_id: 'opt0',
          pool_model: 'smj',
          size: 2140,
          entry_price: 0.5016308203229706,
          current_price: 0.5016308203229706,
          realized_pnl: 0,
          unrealized_pnl: 0,
          updated_at: 1798676291,
        }],
      },
    });
    const rows = await fetchBaoSmjPositions(fakeSigner);
    expect(rows[0].avg_price).toBeCloseTo(0.5016308203229706);
  });

  it('fetches and clears only valid pending token strings', async () => {
    const idA = 'a'.repeat(64);
    const idB = 'b'.repeat(64);
    const fetchSpy = mockFetchOnce(200, { data: { items: [
      { id: idA, token: 'cashuA-token' },
      { id: 'bad', token: 'cashu-invalid' },
      { id: idB, token: 'cashuB-token' },
    ] } });
    await expect(fetchPendingBaoCashuTokens(fakeSigner)).resolves.toEqual([
      { id: idA, token: 'cashuA-token' },
      { id: idB, token: 'cashuB-token' },
    ]);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://relay.bao.network/bao-api/v1/wallet/cashu-pending');

    mockFetchOnce(200, { data: {} });
    await expect(fetchPendingBaoCashuTokens(fakeSigner)).resolves.toEqual([]);

    // A malformed 200 must not look like "you have no pending tokens".
    mockFetchOnce(200, { data: null });
    await expect(fetchPendingBaoCashuTokens(fakeSigner)).rejects.toThrow(/data envelope/);
    mockFetchOnce(200, { data: { items: 'none' } });
    await expect(fetchPendingBaoCashuTokens(fakeSigner)).rejects.toThrow(/malformed items list/);

    const clearSpy = mockFetchOnce(200, { data: { collected: true } });
    await expect(clearPendingBaoCashuTokens(fakeSigner, [idA, idB])).resolves.toBeUndefined();
    const [url, init] = clearSpy.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe('https://relay.bao.network/bao-api/v1/wallet/cashu-collect');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ token_ids: [idA, idB] }));
    const auth = String((init.headers as Record<string, string>).Authorization);
    const event = JSON.parse(atob(auth.slice(6))) as { tags: string[][] };
    expect(event.tags.some(([name, value]) => name === 'payload' && value.length === 64)).toBe(true);
  });
});
