import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBaoMarketPriceHistory } from './useBaoMarketPriceHistory';
import { baoApiFetch } from '@/lib/baoMarketApi';
import type { BaoMarket } from '@/lib/baoMarketParser';

vi.mock('@/lib/baoMarketApi', () => ({ baoApiFetch: vi.fn() }));

const market = {
  marketId: 'market-1',
  outcomes: [
    { id: 'YES', label: 'YES', probability: 0.5 },
    { id: 'NO', label: 'NO', probability: 0.5 },
  ],
} as BaoMarket;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('useBaoMarketPriceHistory error handling', () => {
  it('throws when every outcome and alias fetch fails, so the chart can show an error', async () => {
    vi.mocked(baoApiFetch).mockRejectedValue(new Error('API down'));

    const { result } = renderHook(() => useBaoMarketPriceHistory(market, '1W'), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it('treats a 200 with no prices as an honest empty history, not an error', async () => {
    vi.mocked(baoApiFetch).mockResolvedValue(jsonResponse({ data: { prices: [] } }));

    const { result } = renderHook(() => useBaoMarketPriceHistory(market, '1W'), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({});
  });

  it('keeps real data when only one outcome fails to load', async () => {
    vi.mocked(baoApiFetch).mockImplementation(async (path: string) => {
      if (path.includes('outcome_id=YES')) {
        return jsonResponse({ data: { prices: [{ timestamp: 10, price: 0.6 }] } });
      }
      throw new Error('NO outcome unavailable');
    });

    const { result } = renderHook(() => useBaoMarketPriceHistory(market, '1W'), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ YES: [{ time: 10, price: 0.6 }] });
  });
});
