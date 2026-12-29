import type { NostrEvent } from '@nostrify/nostrify';
import { describe, expect, it, vi } from 'vitest';

import { querySearchRelays, queryWithReachability } from './relayQuery';

function event(id: string, pubkey = 'a'.repeat(64)): NostrEvent {
  return {
    id,
    pubkey,
    kind: 36787,
    created_at: 1,
    content: '',
    tags: [],
    sig: 'b'.repeat(128),
  };
}

describe('querySearchRelays', () => {
  it('queries every search relay directly and merges without waiting for a grouped first EOSE', async () => {
    const first = event('1'.repeat(64));
    const second = event('2'.repeat(64), 'c'.repeat(64));
    const query = vi.fn(async (url: string) => {
      if (url.includes('dreamith')) return [first, second];
      // A fast relay that returns junk must not hide the slower relay's events.
      await new Promise((resolve) => setTimeout(resolve, 25));
      return [first];
    });
    const nostr = { relay: (url: string) => ({ query: () => query(url) }) };

    const result = await querySearchRelays(nostr as never, [{ kinds: [36787] }], undefined, 1000);

    expect(query).toHaveBeenCalledTimes(2);
    expect(result.data.map((e) => e.id)).toEqual([first.id, second.id]);
    expect(result.relayReachable).toBe(true);
  });

  it('returns the answered relay results when another relay times out', async () => {
    const fast = event('3'.repeat(64));
    const slow = event('4'.repeat(64), 'd'.repeat(64));
    const query = vi.fn(async (url: string, _filters?: unknown, opts?: { signal?: AbortSignal }) => {
      if (url.includes('dreamith')) return [fast];
      let aborted = false;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 200);
        opts?.signal?.addEventListener('abort', () => {
          aborted = true;
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      return aborted ? [] : [slow];
    });
    const nostr = {
      relay: (url: string) => ({
        query: (filters: unknown, opts?: { signal?: AbortSignal }) => query(url, filters, opts),
      }),
    };

    const result = await querySearchRelays(nostr as never, [{ kinds: [36787] }], undefined, 30);

    expect(result.data.map((e) => e.id)).toEqual([fast.id]);
    expect(result.relayReachable).toBe(true);
  });

  it('rejects when the caller aborts instead of caching an empty successful read', async () => {
    const controller = new AbortController();
    const nostr = {
      relay: () => ({
        query: (_filters: unknown, opts?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
          }),
      }),
    };

    const pending = querySearchRelays(nostr as never, [{ kinds: [36787] }], controller.signal, 5000);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('queryWithReachability', () => {
  it('throws a caller abort even when the underlying read resolves partial data', async () => {
    const controller = new AbortController();
    const pending = queryWithReachability(
      async () => {
        controller.abort();
        return [];
      },
      controller.signal,
      5000,
    );
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
