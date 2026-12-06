/**
 * useBookReviews reachability: a failed or timed-out relay read must be
 * distinguishable from a genuinely empty review list.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

const mocks = vi.hoisted(() => ({
  query: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(),
}));

const reachability = vi.hoisted(() => ({ relayReachable: true }));

vi.mock('@/lib/relayQuery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/relayQuery')>();
  return {
    ...actual,
    queryWithReachability: async (
      run: Parameters<typeof actual.queryWithReachability>[0],
      parentSignal: AbortSignal | undefined,
      timeoutMs: number,
    ) => {
      const result = await actual.queryWithReachability(run, parentSignal, timeoutMs);
      return { ...result, relayReachable: reachability.relayReachable };
    },
  };
});

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: mocks.query } }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'b'.repeat(64) } }),
}));

import { useBookReviews, useUserBookReview } from './useBookReviews';

const ISBN = '9780140328721';

/** Minimal valid kind 31985 book review event. */
function reviewEvent(id: string): NostrEvent {
  return {
    id: id.repeat(64),
    pubkey: 'c'.repeat(64),
    kind: 31985,
    created_at: 1_700_000_000,
    content: 'Loved it',
    tags: [
      ['d', `isbn:${ISBN}`],
      ['k', 'isbn'],
      ['rating', '0.9'],
    ],
    sig: 'd'.repeat(128),
  };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useBookReviews read state', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('reports a failed read as isError instead of an empty list', async () => {
    mocks.query.mockRejectedValueOnce(new Error('relay down'));

    const { result } = renderHook(() => useBookReviews(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();

    mocks.query.mockResolvedValue([]);
    await result.current.refetch();

    await waitFor(() => expect(result.current.isError).toBe(false));
    expect(result.current.data).toEqual([]);
    expect(result.current.relayReachable).toBe(true);
  });

  it('returns an empty list only after a successful read', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useBookReviews(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(result.current.relayReachable).toBe(true);
  });

  it('marks a timed-out empty read as unreachable', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useBookReviews(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(result.current.relayReachable).toBe(false);
  });

  it('keeps partial reviews when the read timed out', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([reviewEvent('a')]);

    const { result } = renderHook(() => useBookReviews(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0].review.content).toBe('Loved it');
    expect(result.current.relayReachable).toBe(false);
  });
});

describe('useUserBookReview read state', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('reports a timed-out empty read as unreachable instead of "no review"', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useUserBookReview(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(result.current.relayReachable).toBe(false);
  });

  it('returns null only after a successful read that found nothing', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useUserBookReview(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(result.current.relayReachable).toBe(true);
  });

  it('returns the existing review', async () => {
    mocks.query.mockResolvedValue([reviewEvent('a')]);

    const { result } = renderHook(() => useUserBookReview(ISBN), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.review.content).toBe('Loved it');
  });
});
