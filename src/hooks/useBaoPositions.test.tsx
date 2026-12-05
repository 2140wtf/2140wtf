import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BaoPosition } from '@/lib/baoWalletApi';

const mocks = vi.hoisted(() => ({
  clob: vi.fn(),
  smj: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64), signer: { signEvent: vi.fn() } } }),
}));
vi.mock('@/lib/baoWalletApi', () => ({
  fetchBaoPositions: mocks.clob,
  fetchBaoSmjPositions: mocks.smj,
}));

import { useBaoPositions } from './useBaoPositions';

const position = (over: Partial<BaoPosition>): BaoPosition => ({
  market_id: 'market',
  outcome_id: 'YES',
  size: 100,
  avg_price: 0.5,
  realized_pnl: 0,
  unrealized_pnl: 0,
  updated_at: 1,
  ...over,
});

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useBaoPositions', () => {
  beforeEach(() => {
    mocks.clob.mockReset();
    mocks.smj.mockReset();
  });

  it('merges CLOB and SMJ positions newest first', async () => {
    mocks.clob.mockResolvedValue([position({ market_id: 'clob', updated_at: 1 })]);
    mocks.smj.mockResolvedValue([position({ market_id: 'smj', updated_at: 2 })]);

    const { result } = renderHook(() => useBaoPositions(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((p) => p.market_id)).toEqual(['smj', 'clob']);
  });

  it('surfaces a failed SMJ fetch instead of silently showing only CLOB trades', async () => {
    mocks.clob.mockResolvedValue([position({ market_id: 'clob' })]);
    mocks.smj.mockRejectedValue(new Error('smj endpoint down'));

    const { result } = renderHook(() => useBaoPositions(), { wrapper });

    // The old `.catch(() => [])` turned this into partial data (no pool bets)
    // with no error, so "My trades" looked complete when it was not.
    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 5_000 });
  });
});
