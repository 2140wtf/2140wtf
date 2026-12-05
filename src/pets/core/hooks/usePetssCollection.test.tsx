import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';

import { usePetssCollection } from './usePetssCollection';

const PUBKEY = 'a'.repeat(64);

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  groupEvent: vi.fn(),
  group: vi.fn(),
  isEnabled: vi.fn(),
  storeQuery: vi.fn(),
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({
    nostr: {
      query: mocks.query,
      group: mocks.group,
    },
  }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: PUBKEY } }),
}));

vi.mock('@/hooks/useNostrStorage', () => ({
  useNostrStorage: () => ({ store: { query: mocks.storeQuery } }),
}));

vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ isEnabled: mocks.isEnabled }),
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({
    config: {
      relayMetadata: { relays: [], updatedAt: 0 },
      useAppRelays: true,
      useUserRelays: false,
    },
  }),
}));

function petsEvent(id: string, d: string, createdAt = 1000): NostrEvent {
  return {
    id,
    pubkey: PUBKEY,
    created_at: createdAt,
    kind: 31124,
    tags: [
      ['d', d],
      ['b', 'pets:ecosystem:v1'],
      ['name', 'Test Pet'],
      ['stage', 'baby'],
      ['state', 'active'],
      ['last_interaction', String(createdAt)],
    ],
    content: '',
    sig: 'fakesig',
  };
}

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('usePetssCollection repatriation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.group.mockReturnValue({ event: mocks.groupEvent });
    mocks.groupEvent.mockResolvedValue(undefined);
    mocks.isEnabled.mockReturnValue(true);
    mocks.storeQuery.mockResolvedValue([]);
  });

  it('restores cached companions while the relay refresh is still pending', async () => {
    const cached = petsEvent('cached-id', '2140pets-aaaaaaaaaaaa-cached00001');
    mocks.storeQuery.mockResolvedValue([cached]);
    mocks.query.mockReturnValue(new Promise<NostrEvent[]>(() => undefined));

    const { result } = renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(result.current.companions).toHaveLength(1));
    expect(result.current.companions[0].event.id).toBe('cached-id');
    expect(result.current.isLoading).toBe(false);
  });

  it('renders immediately and accepts relay data while IndexedDB is still opening', async () => {
    const relayPet = petsEvent('relay-id', '2140pets-aaaaaaaaaaaa-relay000001');
    mocks.storeQuery.mockReturnValue(new Promise<NostrEvent[]>(() => undefined));
    mocks.query.mockResolvedValue([relayPet]);

    const { result } = renderHook(() => usePetssCollection(), { wrapper });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.companions).toEqual([]);
    await waitFor(() => expect(result.current.companions[0]?.event.id).toBe('relay-id'));
  });

  it('does not erase cached companions when the relay returns no events', async () => {
    const cached = petsEvent('cached-id-2', '2140pets-aaaaaaaaaaaa-cached00002');
    mocks.storeQuery.mockResolvedValue([cached]);
    mocks.query.mockResolvedValue([]);

    const { result } = renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(result.current.companions.map((companion) => companion.event.id)).toEqual(['cached-id-2']);
  });

  it('re-broadcasts fetched pet events to the effective relay set, once per event id', async () => {
    mocks.query.mockResolvedValue([
      petsEvent('repat-id-1', '2140pets-aaaaaaaaaaaa-1111111111'),
      petsEvent('repat-id-2', '2140pets-aaaaaaaaaaaa-2222222222'),
    ]);

    const { result, rerender } = renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(result.current.companions).toHaveLength(2));
    await waitFor(() => expect(mocks.groupEvent).toHaveBeenCalledTimes(2));

    // Both events went to the effective relay group (not the bare pool).
    expect(mocks.group).toHaveBeenCalled();
    const relayUrls = mocks.group.mock.calls[0][0] as string[];
    expect(relayUrls.length).toBeGreaterThan(0);
    const sentIds = mocks.groupEvent.mock.calls.map(([ev]) => (ev as NostrEvent).id);
    expect(sentIds.sort()).toEqual(['repat-id-1', 'repat-id-2']);

    // A rerender with the same data must not re-broadcast (once per session).
    rerender();
    await new Promise((r) => setTimeout(r, 50));
    expect(mocks.groupEvent).toHaveBeenCalledTimes(2);
  });

  it('does not re-broadcast when pets publishing is disabled in preferences', async () => {
    mocks.isEnabled.mockReturnValue(false);
    mocks.query.mockResolvedValue([
      petsEvent('repat-id-3', '2140pets-aaaaaaaaaaaa-3333333333'),
    ]);

    renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(mocks.query).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(mocks.groupEvent).not.toHaveBeenCalled();
  });

  it('retries the re-broadcast after a failed publish', async () => {
    mocks.groupEvent.mockRejectedValueOnce(new Error('relay down'));
    mocks.query.mockResolvedValue([
      petsEvent('repat-id-4', '2140pets-aaaaaaaaaaaa-4444444444'),
    ]);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const retryWrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => usePetssCollection(), { wrapper: retryWrapper });

    // First attempt fails — the id is released for retry.
    await waitFor(() => expect(result.current.companions).toHaveLength(1));
    await waitFor(() => expect(mocks.groupEvent).toHaveBeenCalledTimes(1));

    // A refetch (same event data) triggers the retry, which now succeeds.
    await client.invalidateQueries({ queryKey: ['pets-collection', PUBKEY] });
    await waitFor(() => expect(mocks.groupEvent).toHaveBeenCalledTimes(2));
  });

  it('reports the collection as syncing (not empty) while a cold-cache relay read is pending', async () => {
    mocks.storeQuery.mockResolvedValue([]);
    mocks.query.mockReturnValue(new Promise<NostrEvent[]>(() => undefined));

    const { result } = renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(mocks.query).toHaveBeenCalled());
    expect(result.current.companions).toEqual([]);
    expect(result.current.remoteResolved).toBe(false);
    expect(result.current.remoteError).toBeNull();
    expect(result.current.isFetching).toBe(true);
  });

  it('reports a relay failure with no cache instead of silently returning zero pets', async () => {
    mocks.storeQuery.mockResolvedValue([]);
    mocks.query.mockRejectedValue(new Error('relay down'));

    const { result } = renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(result.current.remoteError).toBeTruthy());
    expect(result.current.companions).toEqual([]);
    expect(result.current.remoteResolved).toBe(true);
  });

  it('keeps known companions when the relay refetch fails', async () => {
    const cached = petsEvent('cached-id-3', '2140pets-aaaaaaaaaaaa-cached00003');
    mocks.storeQuery.mockResolvedValue([cached]);
    mocks.query.mockRejectedValue(new Error('relay down'));

    const { result } = renderHook(() => usePetssCollection(), { wrapper });

    await waitFor(() => expect(result.current.companions).toHaveLength(1));
    await waitFor(() => expect(result.current.remoteError).toBeTruthy());
    expect(result.current.companions[0].event.id).toBe('cached-id-3');
    expect(result.current.remoteResolved).toBe(true);
  });
});
