import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useGammaOrders } from './useGammaOrders';

const retry = vi.fn();

const state = vi.hoisted(() => ({
  conversations: [] as unknown[],
  isLoading: false,
  loadError: null as string | null,
  relayReachable: true,
}));

vi.mock('@/hooks/useDmInbox', () => ({
  useDmInbox: () => ({
    conversations: state.conversations,
    isLoading: state.isLoading,
    loadError: state.loadError,
    relayReachable: state.relayReachable,
    retry,
  }),
}));

beforeEach(() => {
  state.conversations = [];
  state.isLoading = false;
  state.loadError = null;
  state.relayReachable = true;
  retry.mockReset();
});

describe('useGammaOrders — inbox read failures are surfaced', () => {
  it('forwards the inbox loadError and retry so an empty list is not "no orders"', () => {
    state.loadError = 'inbox read failed';

    const { result } = renderHook(() => useGammaOrders('b'.repeat(64)));

    expect(result.current.loadError).toBe('inbox read failed');
    expect(result.current.retry).toBe(retry);
    expect(result.current.orders).toEqual([]);
  });

  it('reports no error for a successful empty inbox read', () => {
    const { result } = renderHook(() => useGammaOrders('b'.repeat(64)));

    expect(result.current.loadError).toBeNull();
    expect(result.current.relayReachable).toBe(true);
    expect(result.current.orders).toEqual([]);
  });

  it('forwards an unreachable inbox so an empty list is not "no orders"', () => {
    state.relayReachable = false;

    const { result } = renderHook(() => useGammaOrders('b'.repeat(64)));

    expect(result.current.loadError).toBeNull();
    expect(result.current.relayReachable).toBe(false);
    expect(result.current.orders).toEqual([]);
  });

  it('propagates the inbox loading state', () => {
    state.isLoading = true;

    const { result } = renderHook(() => useGammaOrders('b'.repeat(64)));

    expect(result.current.isLoading).toBe(true);
  });
});
