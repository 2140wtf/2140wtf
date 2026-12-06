import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useArchiveSearch } from './useArchiveSearch';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useArchiveSearch', () => {
  it('throws on a non-OK HTTP response so the UI does not claim "no results"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));

    const { result } = renderHook(() => useArchiveSearch('doom'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 5000 });
    expect(result.current.data).toBeUndefined();
  });

  it('returns results on a successful archive.org read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        response: {
          numFound: 1,
          docs: [{ identifier: 'doom', title: 'Doom', mediatype: 'software', downloads: 42 }],
        },
      }),
    }));

    const { result } = renderHook(() => useArchiveSearch('doom'), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.[0].identifier).toBe('doom');
  });
});
