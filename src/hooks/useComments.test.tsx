/**
 * useComments reachability: a timed-out read resolves empty, which must not be
 * reported as a genuinely comment-less thread.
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

import { useComments } from './useComments';

const ROOT = '#2140';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const COMMENT: NostrEvent = {
  id: 'a'.repeat(64),
  pubkey: 'b'.repeat(64),
  kind: 1111,
  created_at: 1_700_000_000,
  content: 'nice',
  tags: [['i', ROOT], ['k', '1']],
  sig: 'c'.repeat(128),
};

describe('useComments reachability', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('reports a reachable empty read as genuinely empty', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useComments(ROOT, 500), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.allComments).toEqual([]);
    expect(result.current.relayReachable).toBe(true);
  });

  it('marks a timed-out empty read as unreachable', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useComments(ROOT, 500), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.allComments).toEqual([]);
    expect(result.current.relayReachable).toBe(false);
  });

  it('keeps partial comments when the read timed out', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([COMMENT]);

    const { result } = renderHook(() => useComments(ROOT, 500), { wrapper });

    await waitFor(() => expect(result.current.data?.allComments).toHaveLength(1));
    expect(result.current.data?.topLevelComments).toHaveLength(1);
    expect(result.current.relayReachable).toBe(false);
  });
});
