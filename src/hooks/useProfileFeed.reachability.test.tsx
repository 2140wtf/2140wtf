/**
 * Profile feed/likes reachability: a timed-out empty page must be
 * distinguishable from a genuinely empty tab.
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

import { useProfileFeed, useProfileLikes } from './useProfileFeed';

const PUBKEY = 'a'.repeat(64);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function post(id: string): NostrEvent {
  return {
    id: id.padEnd(64, '0'),
    pubkey: PUBKEY,
    kind: 1,
    created_at: 1_700_000_000,
    content: 'post',
    tags: [],
    sig: 'b'.repeat(128),
  };
}

function reaction(id: string, target: string): NostrEvent {
  return {
    id: id.padEnd(64, '0'),
    pubkey: 'c'.repeat(64),
    kind: 7,
    created_at: 1_700_000_100,
    content: '+',
    tags: [['e', target]],
    sig: 'd'.repeat(128),
  };
}

describe('useProfileFeed reachability', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('records a reachable empty page', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useProfileFeed(PUBKEY, 'posts'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items).toEqual([]);
    expect(result.current.data?.pages[0].relayReachable).toBe(true);
  });

  it('records a timed-out empty page as unreachable', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useProfileFeed(PUBKEY, 'posts'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items).toEqual([]);
    expect(result.current.data?.pages[0].relayReachable).toBe(false);
  });

  it('keeps partial items when the page timed out', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([post('p1')]);

    const { result } = renderHook(() => useProfileFeed(PUBKEY, 'posts'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items).toHaveLength(1);
    expect(result.current.data?.pages[0].relayReachable).toBe(false);
  });
});

describe('useProfileLikes reachability', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('records a reachable empty likes page', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useProfileLikes(PUBKEY, true), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].events).toEqual([]);
    expect(result.current.data?.pages[0].relayReachable).toBe(true);
  });

  it('records a timed-out empty likes page as unreachable', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useProfileLikes(PUBKEY, true), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].events).toEqual([]);
    expect(result.current.data?.pages[0].relayReachable).toBe(false);
  });

  it('keeps partial liked events when the page timed out', async () => {
    reachability.relayReachable = false;
    const liked = post('liked');
    mocks.query.mockImplementation(async (filters) => {
      const filter = (filters as { kinds?: number[]; ids?: string[] }[])[0];
      if (filter.kinds?.includes(7)) return [reaction('r1', liked.id)];
      if (filter.ids) return [liked];
      return [];
    });

    const { result } = renderHook(() => useProfileLikes(PUBKEY, true), { wrapper });

    await waitFor(() => expect(result.current.data?.pages[0].events).toHaveLength(1));
    expect(result.current.data?.pages[0].relayReachable).toBe(false);
    expect(result.current.data?.pages[0].events[0].id).toBe(liked.id);
  });
});
