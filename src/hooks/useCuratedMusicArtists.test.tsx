import type { NostrEvent } from '@nostrify/nostrify';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FALLBACK_ARTIST_PUBKEYS, useCuratedMusicArtists } from './useCuratedMusicArtists';

const queryMock = vi.fn<(filters: unknown) => Promise<NostrEvent[]>>();

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: (filters: unknown) => queryMock(filters) } }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  queryMock.mockReset();
});

describe('useCuratedMusicArtists', () => {
  it('flags the built-in short list when the curator event is missing', async () => {
    queryMock.mockResolvedValue([]);

    const { result } = renderHook(() => useCuratedMusicArtists(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      pubkeys: FALLBACK_ARTIST_PUBKEYS,
      fromFallback: true,
    });
  });

  it('returns the event pubkeys as curated (not fallback) when present', async () => {
    const curated = 'a'.repeat(64);
    queryMock.mockResolvedValue([
      {
        id: 'b'.repeat(64),
        pubkey: 'c'.repeat(64),
        kind: 30000,
        created_at: 1_700_000_000,
        content: '',
        tags: [['d', 'music-list'], ['p', curated]],
        sig: 'd'.repeat(128),
      },
    ]);

    const { result } = renderHook(() => useCuratedMusicArtists(), { wrapper });

    await waitFor(() => expect(result.current.data?.fromFallback).toBe(false));
    expect(result.current.data?.pubkeys).toEqual([curated]);
  });
});
