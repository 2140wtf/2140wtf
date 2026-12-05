import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { useNip99Listings } from './useNip99Listings';

const relay = vi.hoisted(() => ({
  query: vi.fn<(filters: NostrFilter[], opts?: { signal?: AbortSignal }) => Promise<NostrEvent[]>>(),
  group: vi.fn(),
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({
    nostr: {
      query: relay.query,
      group: relay.group,
    },
  }),
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({
    config: {
      relayMetadata: {
        relays: [{ url: 'wss://relay.example', read: true, write: true }],
        updatedAt: 0,
      },
    },
  }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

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

describe('useNip99Listings relay reachability', () => {
  beforeEach(() => {
    relay.query.mockReset();
    relay.group.mockReset();
    relay.group.mockReturnValue({ query: vi.fn().mockResolvedValue([]) });
  });

  it('keeps an answered empty read as a genuine empty shop', async () => {
    relay.query.mockResolvedValue([]);

    const { result } = renderHook(() => useNip99Listings({ category: 'all' }), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.listings).toEqual([]);
    expect(result.current.error).toBeNull();
    expect(result.current.relayUnreachable).toBe(false);
  });

  it('flags an empty read where no relay answered before the deadline', async () => {
    vi.useFakeTimers();
    try {
      relay.query.mockImplementation(neverAnswers);
      relay.group.mockReturnValue({ query: vi.fn(neverAnswers) });

      const { result } = renderHook(() => useNip99Listings({ category: 'all' }), { wrapper });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.listings).toEqual([]);
      expect(result.current.relayUnreachable).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('surfaces a throwing read as an error, not as unreachable-empty', async () => {
    relay.query.mockRejectedValue(new Error('relay refused the read'));

    const { result } = renderHook(() => useNip99Listings({ category: 'all' }), { wrapper });

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toContain('relay refused');
    expect(result.current.relayUnreachable).toBe(false);
  });
});
