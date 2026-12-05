import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';

import {
  KIND_NOSTR_PET_PROFILE,
  PETS_ECOSYSTEM_NAMESPACE,
  getCanonicalNostrPetProfileD,
  parseNostrPetProfileEvent,
  type NostrPetProfile,
} from '@/pets/core/lib/pets';

import { useNostrPetProfile } from './useNostrPetProfile';

const PUBKEY = 'b'.repeat(64);

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  storeQuery: vi.fn(),
  setBootCache: vi.fn(),
  bootCache: { value: null as unknown },
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({
    nostr: { query: mocks.query },
  }),
}));

vi.mock('./useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: PUBKEY } }),
}));

vi.mock('./useLocalStorage', () => ({
  useLocalStorage: () => [mocks.bootCache.value, mocks.setBootCache],
}));

vi.mock('./useNostrStorage', () => ({
  useNostrStorage: () => ({ store: { query: mocks.storeQuery } }),
}));

function profileEvent(createdAt = 1_000): NostrEvent {
  return {
    id: `profile-${createdAt}`,
    pubkey: PUBKEY,
    created_at: createdAt,
    kind: KIND_NOSTR_PET_PROFILE,
    tags: [
      ['d', getCanonicalNostrPetProfileD(PUBKEY)],
      ['b', PETS_ECOSYSTEM_NAMESPACE],
      ['name', 'Fido'],
      ['pets_onboarding_done', 'true'],
    ],
    content: '',
    sig: 'fakesig',
  };
}

function bootCacheWith(profile: NostrPetProfile) {
  return {
    pubkey: PUBKEY,
    profile,
    companion: null,
    cachedAt: Date.now(),
  };
}

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useNostrPetProfile relay resolution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bootCache.value = null;
    mocks.storeQuery.mockResolvedValue([]);
    mocks.query.mockReset();
  });

  it('reports the profile as syncing (not empty) while a cold-cache relay read is pending', async () => {
    mocks.query.mockReturnValue(new Promise<NostrEvent[]>(() => undefined));

    const { result } = renderHook(() => useNostrPetProfile(), { wrapper });

    await waitFor(() => expect(mocks.query).toHaveBeenCalled());
    expect(result.current.profile).toBeNull();
    expect(result.current.remoteResolved).toBe(false);
    expect(result.current.remoteError).toBeNull();
    expect(result.current.isLoading).toBe(true);
  });

  it('reports a relay failure with no cache instead of silently returning no pet', async () => {
    mocks.query.mockRejectedValue(new Error('relay down'));

    const { result } = renderHook(() => useNostrPetProfile(), { wrapper });

    await waitFor(() => expect(result.current.remoteError).toBeTruthy());
    expect(result.current.profile).toBeNull();
    expect(result.current.remoteResolved).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });

  it('keeps a known cached profile when the relay refetch fails', async () => {
    const event = profileEvent();
    const parsed = parseNostrPetProfileEvent(event);
    expect(parsed).toBeTruthy();
    mocks.bootCache.value = bootCacheWith(parsed!);
    mocks.query.mockRejectedValue(new Error('relay down'));

    const { result } = renderHook(() => useNostrPetProfile(), { wrapper });

    await waitFor(() => expect(result.current.remoteError).toBeTruthy());
    expect(result.current.profile).toEqual(parsed);
    expect(result.current.remoteResolved).toBe(true);
    expect(result.current.isLoading).toBe(false);
  });
});
