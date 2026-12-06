import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useNip17Inbox } from './useNip17Inbox';

const mocks = vi.hoisted(() => {
  const query = vi.fn(async () => []);
  // The live subscription blocks until the effect aborts it, so the loop does
  // not spin (and reschedule timers) during the test.
  const req = vi.fn(async function* (
    _filters: unknown,
    opts: { signal: AbortSignal },
  ) {
    await new Promise<void>((resolve) => {
      if (opts.signal.aborted) return resolve();
      opts.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    yield* [];
  });
  const pool = { query, req, event: vi.fn() };
  return {
    query,
    req,
    nostr: { query, req, event: vi.fn(), group: vi.fn(() => pool) },
    backfill: vi.fn(),
    user: { pubkey: 'a'.repeat(64), signer: { nip44: {} } },
    config: { relayMetadata: { relays: [] as unknown[] } },
  };
});

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: mocks.nostr }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: mocks.user }),
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: mocks.config }),
}));

vi.mock('@/lib/nip17Backfill', () => ({
  paginateBackfill: (...args: unknown[]) => mocks.backfill(...args),
}));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('useNip17Inbox read honesty', () => {
  beforeEach(() => {
    queryClient.clear();
    mocks.backfill.mockReset();
    mocks.req.mockClear();
  });

  it('exposes a failed backfill read as loadError instead of an empty inbox', async () => {
    mocks.backfill.mockImplementation(async function* () {
      yield* [];
      throw new Error('relay refused the read');
    });

    const { result } = renderHook(() => useNip17Inbox(), { wrapper });

    await waitFor(() => expect(result.current.loadError).toBe('relay refused the read'));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.conversations).toEqual([]);
  });

  it('keeps a successful empty read empty, not failed', async () => {
    mocks.backfill.mockImplementation(async function* () {
      // A readable inbox with no wraps.
      yield* [];
    });

    const { result } = renderHook(() => useNip17Inbox(), { wrapper });

    await waitFor(() => expect(mocks.backfill).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.loadError).toBeNull();
    expect(result.current.conversations).toEqual([]);
  });

  it('retry restarts the backfill and clears the read error', async () => {
    mocks.backfill.mockImplementation(async function* () {
      yield* [];
      throw new Error('relay refused the read');
    });

    const { result } = renderHook(() => useNip17Inbox(), { wrapper });
    await waitFor(() => expect(result.current.loadError).toBe('relay refused the read'));

    mocks.backfill.mockImplementation(async function* () {
      // Now the relay answers with an empty inbox.
      yield* [];
    });
    const callsBeforeRetry = mocks.backfill.mock.calls.length;
    act(() => result.current.retry());

    await waitFor(() => expect(mocks.backfill.mock.calls.length).toBeGreaterThan(callsBeforeRetry));
    await waitFor(() => expect(result.current.loadError).toBeNull());
    expect(result.current.isLoading).toBe(false);
  });
});
