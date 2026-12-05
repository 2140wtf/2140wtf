import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  balances: {
    data: undefined as undefined | Record<string, number>,
    isLoading: false,
    isError: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: { relayMetadata: { relays: [] } } }),
}));
vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64), signer: { signEvent: vi.fn() } } }),
}));
vi.mock('@/hooks/useCashuSeed', () => ({
  useCashuSeed: () => ({ seedPhrase: 'seed', available: true }),
}));
vi.mock('@/hooks/useNip60Sync', () => ({ useNip60Sync: () => undefined }));
vi.mock('@/hooks/useCashuWallet', () => ({
  useCashuWallet: () => ({ loading: false, totalBalance: 0, balances: {}, allMints: [], mintUrl: null }),
}));
vi.mock('@/hooks/useBaoCashuWallet', () => ({
  useBaoCashuWallet: () => ({ loading: false, totalBalance: 0, balances: {}, allMints: [], mintUrl: null }),
}));
vi.mock('@/hooks/useBaoWalletBalances', () => ({
  useBaoWalletBalances: () => mocks.balances,
}));

import { usePetsWallet } from './usePetsWallet';

const EMPTY_BALANCES = { lightning: 0, ecash: 0, cashu: 0, spark: 0, l1: 0, liquid: 0, ark: 0 };

describe('usePetsWallet custodial BAO balance state', () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.balances = {
      data: undefined,
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
  });

  it('reports a failed first balance read as unavailable instead of an empty wallet', () => {
    mocks.balances = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('balance API offline'),
      refetch: vi.fn(),
    };

    const { result } = renderHook(() => usePetsWallet());

    expect(result.current.baoApiCashuBalance).toBe(0);
    // The numeric 0 is only a fallback; the flag prevents the Shop from
    // presenting it as "0 ₿AO signet" or disabling a purchase.
    expect(result.current.baoApiBalanceUnavailable).toBe(true);
  });

  it('keeps a cached balance usable when a background refetch fails', () => {
    mocks.balances = {
      data: { ...EMPTY_BALANCES, cashu: 500 },
      isLoading: false,
      isError: true,
      error: new Error('refetch failed'),
      refetch: vi.fn(),
    };

    const { result } = renderHook(() => usePetsWallet());

    expect(result.current.baoApiCashuBalance).toBe(500);
    expect(result.current.baoApiBalanceUnavailable).toBe(false);
  });
});
