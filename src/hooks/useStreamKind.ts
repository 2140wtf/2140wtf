import { useNostr } from '@nostrify/react';
import { useState, useEffect, useMemo, useCallback } from 'react';
import type { NostrEvent } from '@nostrify/nostrify';
import { shouldReplaceNostrEvent } from '@/lib/replaceableEvent';

/** AbortError means the effect was torn down, not that the read failed. */
function isAbortError(err: unknown): boolean {
  return (
    err instanceof DOMException
      ? err.name === 'AbortError'
      : err instanceof Error && err.name === 'AbortError'
  );
}

/**
 * Generic streaming hook that fetches an initial batch of events for the given
 * kind(s) and then streams new ones in real-time.
 *
 * Handles deduplication for both regular events (by id) and addressable
 * events (by pubkey+kind+d).
 *
 * Accepts a single kind number or an array of kinds.
 */
export function useStreamKind(kind: number | number[]) {
  const { nostr } = useNostr();
  const [events, setEvents] = useState<NostrEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  /** Non-abort failure of the initial read. Live subscription errors are not surfaced. */
  const [error, setError] = useState<Error | null>(null);
  // Bumping this re-runs the effect (fresh initial read + subscription).
  const [reloadToken, setReloadToken] = useState(0);
  const reload = useCallback(() => setReloadToken((t) => t + 1), []);

  // Normalise to a stable array
  const kinds = useMemo(
    () => (Array.isArray(kind) ? kind : [kind]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(Array.isArray(kind) ? kind.slice().sort() : [kind])],
  );

  const kindsSet = useMemo(() => new Set(kinds), [kinds]);

  useEffect(() => {
    if (kinds.length === 0) {
      setEvents([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    const ac = new AbortController();
    let alive = true;

    setEvents([]);
    setIsLoading(true);
    setError(null);

    const eventMap = new Map<string, NostrEvent>();

    function isAddressable(k: number): boolean {
      return k >= 30000 && k < 40000;
    }

    function dedupeKey(event: NostrEvent): string {
      if (isAddressable(event.kind)) {
        const dTag = event.tags.find(([name]) => name === 'd')?.[1] ?? '';
        return `${event.pubkey}:${event.kind}:${dTag}`;
      }
      return event.id;
    }

    function addEvent(event: NostrEvent) {
      if (!alive) return;
      if (!kindsSet.has(event.kind)) return;

      const now = Math.floor(Date.now() / 1000);
      if (event.created_at > now) return;

      const key = dedupeKey(event);
      const existing = eventMap.get(key);
      if (existing && !shouldReplaceNostrEvent(existing, event)) return;

      eventMap.set(key, event);
      setEvents(Array.from(eventMap.values()).sort((a, b) => b.created_at - a.created_at));
    }

    const filter = { kinds };

    // 1. Fetch initial batch (uses pool, reuses existing connections)
    (async () => {
      try {
        const results = await nostr.query(
          [{ ...filter, limit: 40 }],
          { signal: ac.signal },
        );
        for (const event of results) {
          addEvent(event);
        }
      } catch (err) {
        // Abort means the effect was torn down; anything else is a real read
        // failure the page must be able to show (and retry).
        if (alive && !isAbortError(err)) {
          setError(err instanceof Error ? err : new Error(String(err)));
        }
      }
      if (alive) setIsLoading(false);
    })();

    // 2. Stream new events (uses pool, reuses existing connections)
    (async () => {
      try {
        const now = Math.floor(Date.now() / 1000);
        for await (const msg of nostr.req(
          [{ ...filter, since: now, limit: 0 }],
          { signal: ac.signal },
        )) {
          if (!alive) break;
          if (msg[0] === 'EVENT') {
            addEvent(msg[2]);
          } else if (msg[0] === 'CLOSED') {
            break;
          }
        }
      } catch {
        // abort expected
      }
    })();

    return () => {
      alive = false;
      ac.abort();
    };
  }, [nostr, kinds, kindsSet, reloadToken]);

  return { events, isLoading, error, reload };
}
