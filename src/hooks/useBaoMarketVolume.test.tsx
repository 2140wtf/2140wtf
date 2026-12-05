import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBaoMarketVolume } from './useBaoMarketVolume';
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

describe('useBaoMarketVolume error handling', () => {
  it('throws when every outcome and alias fetch fails, so the chart can show an error', async () => {
    vi.mocked(baoApiFetch).mockRejectedValue(new Error('API down'));

    const { result } = renderHook(() => useBaoMarketVolume(market, '1W'), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it('treats a 200 with no points as zero volume, not an error', async () => {
    vi.mocked(baoApiFetch).mockResolvedValue(jsonResponse({ data: { prices: [] } }));

    const { result } = renderHook(() => useBaoMarketVolume(market, '1W'), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.buckets).toEqual([]);
  });
});
