/**
 * useReplies error surface: a failed relay read must be exposed as `isError`
 * (with `refetch`), never silently presented as "no replies".
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { useReplies } from './useReplies';

const EVENT_ID = 'a'.repeat(64);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useReplies error state', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    reachability.relayReachable = true;
  });

  it('reports a failed read instead of an empty reply list, then clears it after refetch', async () => {
    mocks.query.mockRejectedValueOnce(new Error('relay down'));

    const { result } = renderHook(() => useReplies(EVENT_ID), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();

    mocks.query.mockResolvedValue([]);
    await result.current.refetch();

    await waitFor(() => expect(result.current.isError).toBe(false));
    expect(result.current.data).toEqual([]);
  });

  it('returns an empty array only after a successful read', async () => {
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useReplies(EVENT_ID), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(true);
  });

  it('marks a timed-out empty reply read as unreachable', async () => {
    reachability.relayReachable = false;
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => useReplies(EVENT_ID), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(result.current.relayReachable).toBe(false);
  });

  it('keeps partial replies when the read timed out', async () => {
    reachability.relayReachable = false;
    const reply = {
      id: 'b'.repeat(64),
      pubkey: 'c'.repeat(64),
      kind: 1,
      created_at: 1_700_000_000,
      content: 'reply',
      tags: [['e', EVENT_ID]],
      sig: 'd'.repeat(128),
    };
    // First round returns the reply; no further ids to chase.
    mocks.query.mockResolvedValue([reply]);

    const { result } = renderHook(() => useReplies(EVENT_ID), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(1);
    expect(result.current.relayReachable).toBe(false);
  });

  it('stays idle when no event id is supplied', () => {
    const { result } = renderHook(() => useReplies(undefined), { wrapper });

    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.isError).toBe(false);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
