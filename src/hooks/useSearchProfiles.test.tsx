import type { NostrEvent } from '@nostrify/nostrify';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useSearchProfiles } from './useSearchProfiles';

const mocks = vi.hoisted(() => ({
  query: vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>(),
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: mocks.query } }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
}));

// Keep the query deterministic in tests — no debounce window.
vi.mock('@/hooks/useDebounce', () => ({
  useDebounce: (value: string) => value,
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const ALICE: NostrEvent = {
  id: '4'.repeat(64),
  pubkey: '5'.repeat(64),
  kind: 0,
  created_at: 1_700_000_000,
  content: JSON.stringify({ name: 'alice', display_name: 'Alice' }),
  tags: [],
  sig: '6'.repeat(128),
};

describe('useSearchProfiles', () => {
  beforeEach(() => {
    mocks.query.mockReset();
  });

  it('exposes a relay failure so the page does not claim "no accounts"', async () => {
    mocks.query.mockRejectedValue(new Error('relay unavailable'));

    const { result } = renderHook(() => useSearchProfiles('alice'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toEqual([]);
  });

  it('returns profiles and no error on a successful read', async () => {
    mocks.query.mockResolvedValue([ALICE]);

    const { result } = renderHook(() => useSearchProfiles('alice'), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(result.current.isError).toBe(false);
    expect(result.current.data[0].pubkey).toBe(ALICE.pubkey);
  });
});
