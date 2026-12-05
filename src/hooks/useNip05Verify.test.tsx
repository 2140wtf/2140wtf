import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NostrEvent } from '@nostrify/nostrify';

import { useNip05Verify } from './useNip05Verify';
import { clearNip05Cache, getNip05Cached, getNip05FailureCached } from '@/lib/nip05Cache';

// Relay responses are controlled per test; the HTTP .well-known fetch is
// stubbed globally so each test can simulate CORS blocks and real documents.
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@nostrify/react', () => ({ useNostr: () => ({ nostr: { query } }) }));

const PUBKEY = 'a'.repeat(64);
const OTHER_PUBKEY = 'b'.repeat(64);
const NIP05 = 'alice@example.com';

function kind0(pubkey: string, nip05: string, createdAt = 1_700_000_000): NostrEvent {
  return {
    id: `${pubkey.slice(0, 8)}${createdAt}`.padEnd(64, '0'),
    pubkey,
    kind: 0,
    created_at: createdAt,
    content: JSON.stringify({ name: 'Alice', nip05 }),
    tags: [],
    sig: 'c'.repeat(128),
  };
}

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function okResponse(names: Record<string, string>) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ names }),
  };
}

describe('useNip05Verify', () => {
  beforeEach(async () => {
    query.mockReset();
    await clearNip05Cache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does NOT verify a kind-0 self-claim when the HTTP check is CORS-blocked', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    query.mockResolvedValue([kind0(PUBKEY, NIP05)]);

    const { result } = renderHook(() => useNip05Verify(NIP05, PUBKEY), {
      wrapper: createWrapper(),
    });

    // The claim is still surfaced for UIs that want "claimed"…
    await waitFor(() => expect(result.current.claimedInKind0).toBe(true));

    // …but it is never presented as verification.
    expect(result.current.data).toBe(false);
    expect(result.current.verifiedByHttp).toBe(false);

    // And it must never be written into the shared resolution cache.
    expect(getNip05Cached(NIP05)?.pubkey).toBeUndefined();
    expect(getNip05FailureCached(NIP05)).toBeDefined();
  });

  it('does NOT verify a kind-0 self-claim when the domain says the identifier is absent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({})));
    query.mockResolvedValue([kind0(PUBKEY, NIP05)]);

    const { result } = renderHook(() => useNip05Verify(NIP05, PUBKEY), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.claimedInKind0).toBe(true));
    expect(result.current.data).toBe(false);
    expect(getNip05Cached(NIP05)?.pubkey).toBeUndefined();
  });

  it('verifies when the well-known document maps the identifier to the pubkey', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ alice: PUBKEY })));

    const { result } = renderHook(() => useNip05Verify(NIP05, PUBKEY), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.data).toBe(true));
    expect(result.current.verifiedByHttp).toBe(true);
    expect(result.current.claimedInKind0).toBe(false);
    expect(result.current.isError).toBe(false);
    // HTTP succeeded — no kind-0 fallback query needed.
    expect(query).not.toHaveBeenCalled();
    // The genuine resolution is cached.
    expect(getNip05Cached(NIP05)?.pubkey).toBe(PUBKEY);
  });

  it('does not verify when the domain maps the identifier to a different pubkey', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse({ alice: OTHER_PUBKEY })));

    const { result } = renderHook(() => useNip05Verify(NIP05, PUBKEY), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isFetched).toBe(true));
    expect(result.current.data).toBe(false);
    expect(result.current.verifiedByHttp).toBe(false);
  });
});
