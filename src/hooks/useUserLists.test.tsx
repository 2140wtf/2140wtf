import type { NostrEvent } from '@nostrify/nostrify';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useUserLists } from './useUserLists';

const PK = 'a'.repeat(64);

const mocks = vi.hoisted(() => ({
  query: vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>(),
  publish: vi.fn(),
}));

// Simulate a pool read that resolves but no relay answered before the
// deadline. Existing behaviour (data/value) still flows through the real
// helper, only the reachability verdict is overridden.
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
  useCurrentUser: () => ({
    user: { pubkey: PK, signer: {} },
  }),
}));

vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutateAsync: mocks.publish }),
}));

vi.mock('@/hooks/useNostrStorage', () => ({
  useNostrStorage: () => ({ store: {} }),
}));

vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ isEnabled: () => true }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const LIST_EVENT: NostrEvent = {
  id: '4'.repeat(64),
  pubkey: PK,
  kind: 30000,
  created_at: 1_700_000_000,
  content: '',
  tags: [
    ['d', 'friends'],
    ['title', 'Friends'],
    ['p', 'c'.repeat(64)],
  ],
  sig: '6'.repeat(128),
};

describe('useUserLists', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.publish.mockReset();
    reachability.relayReachable = true;
  });

  it('exposes a relay failure so the page does not claim "no lists"', async () => {
    mocks.query.mockRejectedValue(new Error('relay unavailable'));

    const { result } = renderHook(() => useUserLists(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.lists).toEqual([]);
  });

  it('returns lists and no error on a successful read', async () => {
    mocks.query.mockResolvedValue([LIST_EVENT]);

    const { result } = renderHook(() => useUserLists(), { wrapper });

    await waitFor(() => expect(result.current.lists).toHaveLength(1));
    expect(result.current.isError).toBe(false);
    expect(result.current.lists[0].title).toBe('Friends');
    expect(result.current.lists[0].pubkeys).toEqual(['c'.repeat(64)]);
  });

  it('clears the error after a successful retry', async () => {
    mocks.query
      .mockRejectedValueOnce(new Error('relay unavailable'))
      .mockResolvedValueOnce([LIST_EVENT]);

    const { result } = renderHook(() => useUserLists(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));

    await result.current.refetch();

    await waitFor(() => expect(result.current.isError).toBe(false));
    expect(result.current.lists).toHaveLength(1);
  });

  it('reports a genuinely empty answered read without an error', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useUserLists(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.lists).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(true);
  });

  it('marks a timed-out empty read as unreachable, not as "no lists"', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useUserLists(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.lists).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(false);
  });

  it('keeps partial lists visible when the read timed out', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([LIST_EVENT]);

    const { result } = renderHook(() => useUserLists(), { wrapper });

    await waitFor(() => expect(result.current.lists).toHaveLength(1));
    expect(result.current.relayReachable).toBe(false);
    expect(result.current.lists[0].title).toBe('Friends');
  });
});
