import type { NostrEvent } from '@nostrify/nostrify';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useBookmarks } from './useBookmarks';

const PK = 'a'.repeat(64);

const mocks = vi.hoisted(() => ({
  query: vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>(),
}));

// Simulate a pool read that resolves but no relay answered before the
// deadline. Data still flows through the real helper; only the verdict is
// overridden.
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
  useCurrentUser: () => ({ user: { pubkey: PK } }),
}));

vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock('@/hooks/useNostrStorage', () => ({
  useNostrStorage: () => ({ store: {} }),
}));

vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ isEnabled: () => true }),
}));

vi.mock('@/hooks/useToast', () => ({
  toast: vi.fn(),
  useToast: () => ({ toast: vi.fn() }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const BOOKMARK_LIST: NostrEvent = {
  id: '1'.repeat(64),
  pubkey: PK,
  kind: 10003,
  created_at: 1_700_000_000,
  content: '',
  tags: [['e', '2'.repeat(64)]],
  sig: '3'.repeat(128),
};

const BOOKMARKED_EVENT: NostrEvent = {
  id: '2'.repeat(64),
  pubkey: 'b'.repeat(64),
  kind: 1,
  created_at: 1_700_000_100,
  content: 'bookmarked note',
  tags: [],
  sig: '4'.repeat(128),
};

/** Route the two bookmark queries by their filter shape. */
function mockReads(handlers: {
  list?: () => Promise<NostrEvent[]>;
  events?: () => Promise<NostrEvent[]>;
}) {
  mocks.query.mockImplementation(async (filters) => {
    const filter = (filters as { kinds?: number[]; ids?: string[] }[])[0];
    if (filter.kinds?.includes(10003)) {
      return handlers.list ? handlers.list() : [];
    }
    if (filter.ids) {
      return handlers.events ? handlers.events() : [];
    }
    return [];
  });
}

describe('useBookmarks', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('exposes a failed list read so the page does not claim "no bookmarks"', async () => {
    mockReads({ list: () => Promise.reject(new Error('relay unavailable')) });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.events).toEqual([]);
  });

  it('exposes a failed bookmarked-events read', async () => {
    mockReads({
      list: async () => [BOOKMARK_LIST],
      events: () => Promise.reject(new Error('relay unavailable')),
    });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.bookmarkedIds).toEqual(['2'.repeat(64)]);
    expect(result.current.events).toEqual([]);
  });

  it('returns bookmarked events without an error on a successful read', async () => {
    mockReads({
      list: async () => [BOOKMARK_LIST],
      events: async () => [BOOKMARKED_EVENT],
    });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(result.current.isError).toBe(false);
    expect(result.current.events[0].id).toBe(BOOKMARKED_EVENT.id);
  });

  it('reports a genuinely empty answered read without an error', async () => {
    mockReads({ list: async () => [] });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.events).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(true);
  });

  it('marks a timed-out bookmark list read as unreachable', async () => {
    reachability.relayReachable = false;
    mockReads({ list: async () => [] });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.events).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(false);
  });

  it('marks a timed-out bookmarked-events read as unreachable', async () => {
    reachability.relayReachable = false;
    mockReads({
      list: async () => [BOOKMARK_LIST],
      events: async () => [],
    });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.bookmarkedIds).toEqual(['2'.repeat(64)]));
    await waitFor(() => expect(result.current.isLoadingEvents).toBe(false));
    expect(result.current.events).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(false);
  });

  it('keeps partial bookmarked events when the read timed out', async () => {
    reachability.relayReachable = false;
    mockReads({
      list: async () => [BOOKMARK_LIST],
      events: async () => [BOOKMARKED_EVENT],
    });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(result.current.relayReachable).toBe(false);
    expect(result.current.events[0].id).toBe(BOOKMARKED_EVENT.id);
  });

  it('clears the error after a successful retry', async () => {
    let listCalls = 0;
    mockReads({
      list: async () => {
        listCalls += 1;
        if (listCalls === 1) throw new Error('relay unavailable');
        return [];
      },
    });

    const { result } = renderHook(() => useBookmarks(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));

    await result.current.refetch();

    await waitFor(() => expect(result.current.isError).toBe(false));
    expect(result.current.events).toEqual([]);
  });
});
