/**
 * useTabFeed reachability: each page records whether a relay answered before
 * the deadline so consumers can distinguish empty from unreachable.
 */
import type { NostrEvent } from '@nostrify/nostrify';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>(),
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

vi.mock('@/hooks/useFeedSettings', () => ({
  useFeedSettings: () => ({ feedSettings: {} }),
}));

import { useTabFeed } from './useProfileFeed';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const FILTER = { kinds: [1], authors: ['d'.repeat(64)] };

const POST: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'hello',
  tags: [],
  sig: 'f'.repeat(128),
};

describe('useTabFeed reachability', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('records a reachable empty page', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useTabFeed(FILTER, 'saved-test'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items).toEqual([]);
    expect(result.current.data?.pages[0].relayReachable).toBe(true);
  });

  it('records a timed-out empty page as unreachable', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useTabFeed(FILTER, 'saved-test'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items).toEqual([]);
    expect(result.current.data?.pages[0].relayReachable).toBe(false);
  });

  it('keeps partial items when the page timed out', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([POST]);

    const { result } = renderHook(() => useTabFeed(FILTER, 'saved-test'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items).toHaveLength(1);
    expect(result.current.data?.pages[0].relayReachable).toBe(false);
  });
});
