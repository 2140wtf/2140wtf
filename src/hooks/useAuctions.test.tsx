import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { useAuctionBids, useAuctions } from './useAuctions';
import type { AuctionListing } from '@/lib/cashu/auction';

const relay = vi.hoisted(() => ({
  query: vi.fn<(filters: NostrFilter[], opts?: { signal?: AbortSignal }) => Promise<NostrEvent[]>>(),
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: relay.query } }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const AUCTION: AuctionListing = {
  id: 'seller:auction-1',
  eventId: 'e'.repeat(64),
  pubkey: 'a'.repeat(64),
  dTag: 'auction-1',
  title: 'Test auction',
  summary: '',
  content: '',
  images: [],
  categories: ['auction'],
  status: 'active',
  createdAt: 1_700_000_000,
  startingSats: 5_000,
  closesAt: 4_000_000_000,
  event: {
    id: 'e'.repeat(64),
    pubkey: 'a'.repeat(64),
    kind: 30402,
    tags: [['d', 'auction-1']],
    content: '',
    created_at: 1_700_000_000,
    sig: 'f'.repeat(128),
  },
};

/** A relay read that never answers on its own — only the abort signal ends it. */
function neverAnswers(_filters: NostrFilter[], opts?: { signal?: AbortSignal }): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    if (opts?.signal?.aborted) {
      resolve([]);
      return;
    }
    opts?.signal?.addEventListener('abort', () => resolve([]), { once: true });
  });
}

describe('useAuctionBids', () => {
  beforeEach(() => {
    relay.query.mockReset();
  });

  it('reports a settled empty read as zero bids (not an error)', async () => {
    relay.query.mockResolvedValue([]);

    const { result } = renderHook(() => useAuctionBids(AUCTION), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isSettled).toBe(true);
    expect(result.current.isError).toBe(false);
    expect(result.current.bidState.highest).toBeNull();
    expect(result.current.bidState.sorted).toEqual([]);
  });

  it('marks a rejected bid read as an error, not as an empty history', async () => {
    relay.query.mockRejectedValue(new Error('relay down'));

    const { result } = renderHook(() => useAuctionBids(AUCTION), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 4_000 });
    expect(result.current.isSettled).toBe(false);
    expect(result.current.bidState.highest).toBeNull();
  });

  it('marks a timed-out empty read as an error instead of "no bids"', async () => {
    vi.useFakeTimers();
    try {
      relay.query.mockImplementation(neverAnswers);

      const { result } = renderHook(() => useAuctionBids(AUCTION), { wrapper });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });

      expect(result.current.isError).toBe(true);
      expect(result.current.isSettled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('useAuctions', () => {
  beforeEach(() => {
    relay.query.mockReset();
  });

  it('keeps a settled empty read as a genuine empty marketplace', async () => {
    relay.query.mockResolvedValue([]);

    const { result } = renderHook(() => useAuctions(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.relayUnreachable).toBe(false);
  });

  it('reports relayUnreachable when the query settles empty without a relay answering', async () => {
    vi.useFakeTimers();
    try {
      relay.query.mockImplementation(neverAnswers);

      const { result } = renderHook(() => useAuctions(), { wrapper });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(25_000);
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.auctions).toEqual([]);
      expect(result.current.relayUnreachable).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
