import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { queryWithReachability } from '@/lib/relayQuery';
import type { NostrEvent } from '@nostrify/nostrify';

/** Max rounds of recursive fetching to avoid runaway loops. */
const MAX_FETCH_DEPTH = 5;

/** Deadline per reply round; the pool resolves partial/empty on timeout. */
const REPLIES_TIMEOUT_MS = 5_000;

/**
 * Fetches the full reply tree for a given event ID.
 *
 * Some clients only tag the immediate parent in their e-tags, not the thread
 * root. A single `#e: [rootId]` query misses those deeper replies. This hook
 * fetches replies iteratively: after the initial query it collects all new
 * event IDs and queries for their replies too, repeating until no new events
 * are discovered (up to MAX_FETCH_DEPTH rounds).
 */
export function useReplies(eventId: string | undefined) {
  const { nostr } = useNostr();

  const query = useQuery<{ events: NostrEvent[]; relayReachable: boolean }>({
    queryKey: ['replies', eventId ?? ''],
    queryFn: async ({ signal }) => {
      if (!eventId) return { events: [], relayReachable: true };

      const seen = new Map<string, NostrEvent>();
      let idsToQuery = [eventId];
      let relayReachable = true;

      for (let depth = 0; depth < MAX_FETCH_DEPTH && idsToQuery.length > 0; depth++) {
        const read = await queryWithReachability(
          (readSignal) =>
            nostr.query(
              [
                { kinds: [1, 1111], '#e': idsToQuery, limit: 200 },
                { kinds: [1111], '#E': idsToQuery, limit: 200 },
              ],
              { signal: readSignal },
            ),
          signal,
          REPLIES_TIMEOUT_MS,
        );
        relayReachable = relayReachable && read.relayReachable;

        // Collect newly discovered event IDs for the next round
        const newIds: string[] = [];
        for (const e of read.data) {
          if (!seen.has(e.id)) {
            seen.set(e.id, e);
            newIds.push(e.id);
          }
        }

        idsToQuery = newIds;
      }

      // Sort oldest first for threaded conversation view
      return {
        events: [...seen.values()].sort((a, b) => a.created_at - b.created_at),
        relayReachable,
      };
    },
    enabled: !!eventId,
    staleTime: 30 * 1000,
  });

  return {
    ...query,
    /** The reply events (unchanged shape for existing callers). */
    data: query.data?.events,
    /**
     * Whether every reply round completed before its deadline. False with an
     * empty list means the relays did not answer — not "no replies".
     */
    relayReachable: query.data?.relayReachable,
  };
}
