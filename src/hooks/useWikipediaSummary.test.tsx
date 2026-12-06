import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWikipediaSummary } from './useWikipediaSummary';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('useWikipediaSummary read state', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('treats a 404 as a genuinely missing article (null, no error)', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 404 }));

    const { result } = renderHook(() => useWikipediaSummary('No such article'), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.isError).toBe(false);
  });

  it('treats a 5xx as a failed read, not a missing article', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 503 }));

    const { result } = renderHook(() => useWikipediaSummary('Bitcoin'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 6000 });
    expect(result.current.data).toBeUndefined();
  });

  it('treats a network failure as a failed read', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));

    const { result } = renderHook(() => useWikipediaSummary('Bitcoin'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 6000 });
  });

  it('returns a real summary on success', async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse({
      title: 'Bitcoin',
      extract: 'Bitcoin is a cryptocurrency.',
      extract_html: '<p>Bitcoin is a cryptocurrency.</p>',
      description: 'Cryptocurrency',
      type: 'standard',
      content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Bitcoin' } },
    }));

    const { result } = renderHook(() => useWikipediaSummary('Bitcoin'), { wrapper });

    await waitFor(() => expect(result.current.data?.title).toBe('Bitcoin'));
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.articleUrl).toBe('https://en.wikipedia.org/wiki/Bitcoin');
  });
});
