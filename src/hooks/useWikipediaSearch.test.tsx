import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useWikipediaSearch } from './useWikipediaSearch';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('useWikipediaSearch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('turns an HTTP failure into a query error, not an empty result', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 503));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useWikipediaSearch('bitcoin'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 5000 });
    expect(result.current.data).toBeUndefined();
  });

  it('still treats a successful empty response as a genuine empty result', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ query: { pages: {} } }));
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useWikipediaSearch('zzzznothing'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.isError).toBe(false);
    expect(result.current.data).toEqual([]);
  });
});
