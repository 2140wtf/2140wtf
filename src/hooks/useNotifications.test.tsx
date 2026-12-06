import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NostrEvent } from '@nostrify/nostrify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useNotifications } from './useNotifications';
import { useUnreadNotificationsCount } from './useHasUnreadNotifications';
import { toast } from '@/hooks/useToast';

const h = vi.hoisted(() => ({
  query: vi.fn(),
  req: vi.fn(),
  mutateAsync: vi.fn(),
  clearReadIds: vi.fn(),
  setLocalCursor: vi.fn(),
  readIds: new Set<string>(),
  pubkey: 'a'.repeat(64),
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

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: h.query, req: h.req } }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: h.pubkey }, metadata: undefined }),
}));

vi.mock('@/hooks/useEncryptedSettings', () => ({
  useEncryptedSettings: () => ({
    settings: { notificationsCursor: 0 },
    updateSettings: { mutateAsync: h.mutateAsync },
    hasNip44Support: true,
  }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
}));

vi.mock('@/hooks/useReadNotificationIds', () => ({
  useReadNotificationIds: () => ({
    readIds: h.readIds,
    markIdsRead: vi.fn(),
    clearReadIds: h.clearReadIds,
  }),
  getLocalNotificationsCursor: () => 0,
  setLocalNotificationsCursor: (...args: unknown[]) => h.setLocalCursor(...args),
}));

vi.mock('@/hooks/useToast', () => ({ toast: vi.fn() }));

const OTHER_PUBKEY = 'b'.repeat(64);

function reaction(id: string, createdAt = 2000): NostrEvent {
  return {
    id: id.padEnd(64, '0'),
    pubkey: OTHER_PUBKEY,
    kind: 7,
    created_at: createdAt,
    content: '+',
    tags: [['e', 'referenced-note']],
    sig: 'c'.repeat(128),
  };
}function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => {
  h.query.mockReset();
  h.mutateAsync.mockReset();
  h.clearReadIds.mockReset();
  h.setLocalCursor.mockReset();
  vi.mocked(toast).mockReset();
  reachability.relayReachable = true;
  h.req.mockImplementation(() => (async function* () {})());
});

describe('useNotifications failure states', () => {
  it('exposes a failed query instead of looking like an empty inbox', async () => {
    h.query.mockRejectedValue(new Error('relay down'));

    const { result } = renderHook(() => useNotifications(), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.hasFetched).toBe(true);
    expect(result.current.error?.message).toBe('relay down');
  });

  it('reports a reachable empty inbox as genuinely empty', async () => {
    h.query.mockResolvedValue([]);

    const { result } = renderHook(() => useNotifications(), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.hasFetched).toBe(true));
    expect(result.current.items).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(true);
  });

  it('marks a timed-out empty inbox as unreachable', async () => {
    reachability.relayReachable = false;
    h.query.mockResolvedValue([]);

    const { result } = renderHook(() => useNotifications(), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.hasFetched).toBe(true));
    expect(result.current.items).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.relayReachable).toBe(false);
  });

  it('keeps partial notifications when the read timed out', async () => {
    reachability.relayReachable = false;
    h.query.mockResolvedValue([reaction('reaction-1')]);

    const { result } = renderHook(() => useNotifications(), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.relayReachable).toBe(false);
  });

  it('surfaces a failed mark-all-as-read sync and can retry it', async () => {
    h.query.mockResolvedValue([reaction('reaction-1')]);
    h.mutateAsync.mockRejectedValueOnce(new Error('signer denied'));

    const { result } = renderHook(() => useNotifications(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    await act(async () => {
      await result.current.markAsRead();
    });

    expect(h.setLocalCursor).toHaveBeenCalledWith(h.pubkey, 2000);
    expect(vi.mocked(toast)).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('sync') }),
    );
    expect(result.current.markAsReadError?.message).toBe('signer denied');

    h.mutateAsync.mockResolvedValueOnce({});
    await act(async () => {
      await result.current.retryMarkAsRead();
    });

    expect(h.mutateAsync).toHaveBeenLastCalledWith({ notificationsCursor: 2000 });
    expect(result.current.markAsReadError).toBeNull();
  });
});

describe('useUnreadNotificationsCount', () => {
  it('reports 99+ when the capped query comes back full', async () => {
    h.query.mockResolvedValue(
      Array.from({ length: 99 }, (_, i) => reaction(`reaction-${i}`, 2000 + i)),
    );

    const { result } = renderHook(() => useUnreadNotificationsCount(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.count).toBe(99));
    expect(result.current.atLeast).toBe(true);
  });

  it('reports an exact count below the cap', async () => {
    h.query.mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => reaction(`reaction-${i}`, 2000 + i)),
    );

    const { result } = renderHook(() => useUnreadNotificationsCount(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.count).toBe(5));
    expect(result.current.atLeast).toBe(false);
  });
});
