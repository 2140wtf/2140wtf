import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { useNip17Inbox } from './useNip17Inbox';

type QueryOptions = { signal?: AbortSignal };
type PageReader = (filter: NostrFilter, opts?: QueryOptions) => Promise<NostrEvent[]>;

const mocks = vi.hoisted(() => {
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

  return {
    // Per-test behaviour of the kind-1059 backfill read.
    readPage: (async () => []) as PageReader,
    req,
    user: { pubkey: 'a'.repeat(64), signer: { nip44: {} } },
    config: { relayMetadata: { relays: [] as unknown[] } },
  };
});

vi.mock('@nostrify/react', () => {
  const query = vi.fn(async (filters: NostrFilter[], opts?: QueryOptions) => {
    const kind = filters[0]?.kinds?.[0];
    if (kind !== 1059) return [];
    return mocks.readPage(filters[0], opts);
  });
  const pool = { query, req: mocks.req };
  const nostr = { ...pool, group: () => pool };
  return {
    useNostr: () => ({
      // Relay-list lookups (10050/10002) resolve empty; only the gift-wrap
      // backfill (1059) is driven by the test. `group()` mirrors that pool.
      nostr,
    }),
  };
});

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: mocks.user }),
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: mocks.config }),
}));

// Unwrapping real NIP-17 crypto is not what these tests cover; the wrap shape
// is enough to prove partial data survives an unreachable page.
vi.mock('@/lib/nip17', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/nip17')>();
  return {
    ...actual,
    unwrapNip17Message: vi.fn(async (wrap: NostrEvent) => ({
      id: `rumor-${wrap.id}`,
      wrapId: wrap.id,
      kind: 14,
      sender: 'b'.repeat(64),
      recipients: ['a'.repeat(64)],
      content: 'hello',
      tags: [],
      createdAt: wrap.created_at,
    })),
  };
});

/** A relay read that never answers on its own — only the abort signal ends it. */
function neverAnswers(_filter: NostrFilter, opts?: QueryOptions): Promise<NostrEvent[]> {
  return new Promise((resolve) => {
    if (opts?.signal?.aborted) {
      resolve([]);
      return;
    }
    opts?.signal?.addEventListener('abort', () => resolve([]), { once: true });
  });
}

function wrapAt(createdAt: number, id = 'wrap-1'): NostrEvent {
  return {
    id,
    kind: 1059,
    pubkey: 'c'.repeat(64),
    created_at: createdAt,
    tags: [],
    content: '',
    sig: '',
  };
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('useNip17Inbox relay reachability', () => {
  beforeEach(() => {
    queryClient.clear();
    mocks.req.mockClear();
    mocks.readPage = async () => [];
  });

  it('keeps an answered empty read as a genuine empty inbox', async () => {
    const { result } = renderHook(() => useNip17Inbox(), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.loadError).toBeNull();
    expect(result.current.relayReachable).toBe(true);
    expect(result.current.conversations).toEqual([]);
  });

  it('marks a silent timeout as unreachable, not as an empty inbox', async () => {
    vi.useFakeTimers();
    try {
      mocks.readPage = neverAnswers;

      const { result } = renderHook(() => useNip17Inbox(), { wrapper });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.loadError).toBeNull();
      expect(result.current.relayReachable).toBe(false);
      expect(result.current.conversations).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps partial conversations when a later page never answers', async () => {
    vi.useFakeTimers();
    try {
      let page = 0;
      mocks.readPage = async (filter, opts) => {
        page += 1;
        if (page === 1) return [wrapAt(1_700_000_000)];
        return neverAnswers(filter, opts);
      };

      const { result } = renderHook(() => useNip17Inbox(), { wrapper });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.loadError).toBeNull();
      expect(result.current.relayReachable).toBe(false);
      expect(result.current.conversations).toHaveLength(1);
      expect(result.current.conversations[0].messages[0].content).toBe('hello');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not report an unmount abort as unreachable', async () => {
    vi.useFakeTimers();
    try {
      mocks.readPage = neverAnswers;

      const { result, unmount } = renderHook(() => useNip17Inbox(), { wrapper });

      unmount();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      // The read was cancelled, not answered: it must never be relabelled as
      // "no relay reachable" after the component is gone.
      expect(result.current.relayReachable).not.toBe(false);
      expect(result.current.loadError).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
