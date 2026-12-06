import type { NostrEvent } from '@nostrify/nostrify';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useStreamPosts } from './useStreamPosts';

const mocks = vi.hoisted(() => {
  const query = vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>();
  const req = vi.fn<(...args: unknown[]) => AsyncGenerator<unknown>>();
  // Stable identity — the hook's effect depends on `nostr`.
  return { query, req, nostr: { query, group: () => ({ req }) } };
});

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: mocks.nostr }),
}));

vi.mock('@/hooks/useFeedSettings', () => ({
  useFeedSettings: () => ({ feedSettings: {} }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useContentFilters', () => ({
  useContentFilters: () => ({ shouldFilterEvent: () => false }),
}));

function emptyStream(): AsyncGenerator<unknown> {
  return (async function* () {
    // no events
  })();
}

const POST: NostrEvent = {
  id: '7'.repeat(64),
  pubkey: '8'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'a bitcoin post',
  tags: [],
  sig: '9'.repeat(128),
};

const OPTIONS = { includeReplies: true, mediaType: 'all' as const };

describe('useStreamPosts', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.req.mockReset();
    mocks.req.mockImplementation(() => emptyStream());
  });

  it('exposes a non-abort initial read failure so the page does not claim "no posts"', async () => {
    mocks.query.mockRejectedValue(new Error('relay unavailable'));

    const { result } = renderHook(() => useStreamPosts('bitcoin', OPTIONS));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe('relay unavailable');
    expect(result.current.posts).toEqual([]);
  });

  it('does not surface an AbortError as a failure', async () => {
    mocks.query.mockRejectedValue(new DOMException('aborted', 'AbortError'));

    const { result } = renderHook(() => useStreamPosts('bitcoin', OPTIONS));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it('reload() retries the initial read and clears the error', async () => {
    mocks.query.mockRejectedValueOnce(new Error('relay unavailable'));

    const { result } = renderHook(() => useStreamPosts('bitcoin', OPTIONS));

    await waitFor(() => expect(result.current.error).not.toBeNull());

    mocks.query.mockResolvedValueOnce([POST]);
    act(() => result.current.reload());

    await waitFor(() => expect(result.current.posts).toHaveLength(1));
    expect(result.current.error).toBeNull();
    expect(result.current.posts[0].id).toBe(POST.id);
  });
});
