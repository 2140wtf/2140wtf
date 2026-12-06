import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { useFeed } from './useFeed';
import { useInfiniteHotFeed } from './useTrending';
import { useBookFeed } from './useBookFeed';

const state = vi.hoisted(() => ({
  relayReachable: false,
}));

// The primary relay read is the only thing that decides reachability; stub the
// wrapper so the test asserts the hooks carry the flag onto their pages rather
// than re-testing the timeout machinery.
vi.mock('@/lib/relayQuery', () => ({
  queryWithReachability: async () => ({ data: [], relayReachable: state.relayReachable }),
}));

vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () =>
      ({
        nostr: {
          query: async () => [],
          group: () => ({ query: async () => [] }),
        },
      }) as unknown as ReturnType<typeof actual.useNostr>,
  };
});

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
}));

vi.mock('@/hooks/useLoveList', () => ({
  useLoveList: () => ({ lovedPubkeys: [] }),
}));

vi.mock('@/hooks/useMutedAuthorFilter', () => ({
  useMutedAuthorFilter: () => ({
    excludeMuted: (pubkeys: string[]) => pubkeys,
    mutedKey: '',
  }),
}));

vi.mock('@/hooks/useFeedSettings', () => ({
  useFeedSettings: () => ({
    feedSettings: {
      followsFeedShowReplies: true,
    },
  }),
}));

vi.mock('@/hooks/useNostrStorage', () => ({
  useNostrStorage: () => ({
    store: {
      query: async () => [],
      event: async () => undefined,
    },
  }),
}));

function wrapper({ children }: { children: React.ReactNode }) {
  return <TestApp>{children}</TestApp>;
}

beforeEach(() => {
  state.relayReachable = false;
});

describe('feed hooks carry relay reachability on every page', () => {
  it('useFeed flags a timed-out empty page as unreachable', async () => {
    const { result } = renderHook(() => useFeed('global'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.pages[0]).toMatchObject({ items: [], relayReachable: false });
  });

  it('useFeed flags an answered empty page as reachable', async () => {
    state.relayReachable = true;
    const { result } = renderHook(() => useFeed('global'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.pages[0]).toMatchObject({ items: [], relayReachable: true });
  });

  it('useInfiniteHotFeed flags a timed-out empty page as unreachable', async () => {
    const { result } = renderHook(() => useInfiniteHotFeed([1]), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.pages[0]).toMatchObject({ events: [], relayReachable: false });
  });

  it('useBookFeed flags a timed-out empty page as unreachable', async () => {
    const { result } = renderHook(() => useBookFeed('global'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.pages[0]).toMatchObject({ events: [], relayReachable: false });
  });
});
