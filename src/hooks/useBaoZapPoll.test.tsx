import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NostrEvent } from '@nostrify/nostrify';

import { useBaoZapPollEvent } from './useBaoZapPoll';

const mocks = vi.hoisted(() => ({ relayUrls: [] as string[] }));

vi.mock('@nostrify/nostrify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/nostrify')>();
  class MockNRelay1 {
    constructor(url: string) {
      mocks.relayUrls.push(url);
    }
    async query() {
      return [] as NostrEvent[];
    }
    async close() {}
  }
  return { ...actual, NRelay1: MockNRelay1 };
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const marketEvent: NostrEvent = {
  id: 'a'.repeat(64),
  pubkey: 'b'.repeat(64),
  kind: 38000,
  created_at: 1_700_000_000,
  tags: [['poll', 'poll-1']],
  content: '',
  sig: 'c'.repeat(128),
};

describe('useBaoZapPollEvent', () => {
  it('queries the canonical relay.bao.markets host for the linked zap poll', async () => {
    const { result } = renderHook(() => useBaoZapPollEvent(marketEvent), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mocks.relayUrls).toEqual(['wss://relay.bao.markets']);
  });
});
