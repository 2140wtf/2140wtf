/**
 * useCourtAuditAnchors tests - one-shot anchor read, no live relay.
 *
 * `@nostrify/nostrify` is mocked at module level (same pattern as
 * useCourtConfirmations.test.ts), so the relay URL, the filter and the error
 * path are all observable without network I/O.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import {
  COURT_AUDIT_ANCHOR_KIND,
  COURT_AUDIT_ANCHOR_LABEL,
  deriveCourtAuditChainId,
} from '@/baofund/lib/court/courtAuditAnchor';
import { useCourtAuditAnchors } from './useCourtAuditAnchors';

const SK = generateSecretKey();
const PUB = getPublicKey(SK);

const relayState = vi.hoisted(() => ({
  urls: [] as string[],
  filters: [] as unknown[],
  events: [] as unknown[],
  fail: false,
}));

vi.mock('@nostrify/nostrify', () => {
  class MockNRelay1 {
    constructor(url: string) {
      relayState.urls.push(url);
    }
    async query(filter: unknown) {
      relayState.filters.push(filter);
      if (relayState.fail) throw new Error('relay down');
      return relayState.events;
    }
    async close() {}
  }
  return { NRelay1: MockNRelay1 };
});

/** A signed testnet head anchor, shaped like the published ones. */
function anchor(sequence = 81) {
  const network = 'testnet' as const;
  const chainId = deriveCourtAuditChainId(network);
  const headTimestamp = 1_799_000_000;
  const anchoredAt = headTimestamp + 30;
  return finalizeEvent(
    {
      kind: COURT_AUDIT_ANCHOR_KIND,
      created_at: anchoredAt,
      tags: [
        ['l', COURT_AUDIT_ANCHOR_LABEL],
        ['n', network],
        ['chain', chainId],
      ],
      content: JSON.stringify({
        v: 1,
        chainId,
        network,
        sequence,
        headHash: 'ab'.repeat(32),
        headTimestamp,
        anchoredAt,
      }),
    },
    SK,
  );
}

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  relayState.urls = [];
  relayState.filters = [];
  relayState.events = [];
  relayState.fail = false;
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('useCourtAuditAnchors', () => {
  it('does no network I/O when no auditor key is pinned', async () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_ANCHOR_PUBKEYS', '');
    const { result } = renderHook(() => useCourtAuditAnchors('testnet'), { wrapper });

    expect(result.current.view.configured).toBe(false);
    expect(result.current.view.verified).toBe(false);
    expect(result.current.isLoading).toBe(false);
    expect(relayState.urls).toEqual([]);
  });

  it('reads the testnet anchor from the testnet markets relay', async () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_ANCHOR_PUBKEYS', PUB);
    relayState.events = [anchor(81)];
    const { result } = renderHook(() => useCourtAuditAnchors('testnet'), { wrapper });

    await waitFor(() => expect(result.current.view.verified).toBe(true));
    expect(relayState.urls).toEqual(['wss://relay-testnet.bao.markets']);
    expect(result.current.relay).toBe('wss://relay-testnet.bao.markets');
    expect(result.current.view.latest?.sequence).toBe(81);
    expect(result.current.isError).toBe(false);
  });

  it('asks only for Court head anchors, newest ten', async () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_ANCHOR_PUBKEYS', PUB);
    relayState.events = [anchor()];
    const { result } = renderHook(() => useCourtAuditAnchors('testnet'), { wrapper });

    await waitFor(() => expect(result.current.view.verified).toBe(true));
    expect(relayState.filters[0]).toEqual([
      { kinds: [COURT_AUDIT_ANCHOR_KIND], '#l': [COURT_AUDIT_ANCHOR_LABEL], limit: 10 },
    ]);
  });

  it('reads the demo anchor stream from relay.bao.markets and reports none published', async () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_ANCHOR_PUBKEYS', PUB);
    relayState.events = [];
    const { result } = renderHook(() => useCourtAuditAnchors('demo'), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await waitFor(() => expect(result.current.view.configured).toBe(true));
    expect(relayState.urls).toEqual(['wss://relay.bao.markets']);
    expect(result.current.view.observedCount).toBe(0);
    expect(result.current.view.verified).toBe(false);
  });

  it('surfaces a relay failure as an error, not as "no anchor published"', async () => {
    vi.stubEnv('VITE_FUND_COURT_AUDIT_ANCHOR_PUBKEYS', PUB);
    relayState.fail = true;
    const { result } = renderHook(() => useCourtAuditAnchors('testnet'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    // The view is still the empty one: the UI must not read "0 anchors" as fact.
    expect(result.current.view.observedCount).toBe(0);
    expect(result.current.view.verified).toBe(false);
  });
});
