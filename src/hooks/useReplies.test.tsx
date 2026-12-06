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
  });

  it('stays idle when no event id is supplied', () => {
    const { result } = renderHook(() => useReplies(undefined), { wrapper });

    expect(result.current.fetchStatus).toBe('idle');
    expect(result.current.isError).toBe(false);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
