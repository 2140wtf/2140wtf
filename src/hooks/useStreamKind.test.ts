import type { NostrEvent } from '@nostrify/nostrify';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStreamKind } from './useStreamKind';

const mocks = vi.hoisted(() => {
  const query = vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>();
  const req = vi.fn<(...args: unknown[]) => AsyncGenerator<unknown>>();
  // One stable object: the hook's effect depends on `nostr` identity, so a
  // fresh object per render would retrigger the effect forever.
  return { query, req, nostr: { query, req } };
});

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: mocks.nostr }),
}));

/** A live subscription that immediately closes without yielding events. */
function emptyStream(): AsyncGenerator<unknown> {
  return (async function* () {
    // no events
  })();
}

const STREAM: NostrEvent = {
  id: '1'.repeat(64),
  pubkey: '2'.repeat(64),
  kind: 30311,
  created_at: 1_700_000_000,
  content: '',
  tags: [['d', 'stream-1'], ['title', 'Test stream']],
  sig: '3'.repeat(128),
};

describe('useStreamKind', () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.req.mockReset();
    mocks.req.mockImplementation(() => emptyStream());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('exposes a non-abort initial read failure instead of reporting an empty result', async () => {
    mocks.query.mockRejectedValue(new Error('relay unavailable'));

    const { result } = renderHook(() => useStreamKind(30311));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe('relay unavailable');
    expect(result.current.events).toEqual([]);
  });

  it('does not surface an AbortError as a failure', async () => {
    mocks.query.mockRejectedValue(new DOMException('aborted', 'AbortError'));

    const { result } = renderHook(() => useStreamKind(30311));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it('reload() retries the initial read and clears the error on success', async () => {
    mocks.query.mockRejectedValueOnce(new Error('relay unavailable'));

    const { result } = renderHook(() => useStreamKind(30311));

    await waitFor(() => expect(result.current.error).not.toBeNull());

    mocks.query.mockResolvedValueOnce([STREAM]);
    act(() => result.current.reload());

    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(result.current.error).toBeNull();
    expect(result.current.events[0].id).toBe(STREAM.id);
  });
});
