import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { queryWithReachability } from '@/lib/relayQuery';
import { partitionCommentSpamEvents } from '@/lib/feedUtils';
import type { NostrEvent } from '@nostrify/nostrify';

/** Max rounds of recursive fetching to avoid runaway loops. */
const MAX_FETCH_DEPTH = 5;

/** Deadline per reply round; the pool resolves partial/empty on timeout. */
const REPLIES_TIMEOUT_MS = 5_000;

/** Replies split into what renders and the spam folded behind a reveal. */
export interface RepliesPage {
  visible: NostrEvent[];
  hidden: NostrEvent[];
  relayReachable: boolean;
}

/**
 * Fetches the full reply tree for a given event ID.
 *
 * Some clients only tag the immediate parent in their e-tags, not the thread
 * root. A single `#e: [rootId]` query misses those deeper replies. This hook
 * fetches replies iteratively: after the initial query it collects all new
 * event IDs and queries for their replies too, repeating until no new events
 * are discovered (up to MAX_FETCH_DEPTH rounds).
 *
 * Phishing replies and coordinated campaign runs are returned as `hidden`
 * rather than dropped, so the thread can offer "N likely spam — show".
 */
export function useReplies(
  eventId: string | undefined,
  options: { protectedPubkeys?: ReadonlySet<string> } = {},
) {
  const { nostr } = useNostr();
  const protectedPubkeys = options.protectedPubkeys;
  const protectedCount = protectedPubkeys?.size ?? 0;

  const query = useQuery<RepliesPage>({
    queryKey: ['replies', eventId ?? '', protectedCount],
    queryFn: async ({ signal }) => {
      if (!eventId) return { visible: [], hidden: [], relayReachable: true };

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

      const partition = partitionCommentSpamEvents(
        [...seen.values()],
        Math.floor(Date.now() / 1000),
        { protectedPubkeys },
      );

      const byOldest = (a: NostrEvent, b: NostrEvent) => a.created_at - b.created_at;
      return {
        visible: partition.visible.sort(byOldest),
        hidden: partition.hidden.sort(byOldest),
        relayReachable,
      };
    },
    enabled: !!eventId,
    staleTime: 30 * 1000,
  });

  return {
    ...query,
    /** The reply events (unchanged shape for existing callers). */
    data: query.data?.visible,
    /** Campaign/phishing replies withheld from the list, for a reveal row. */
    hiddenSpam: query.data?.hidden ?? [],
    /**
     * Whether every reply round completed before its deadline. False with an
     * empty list means the relays did not answer — not "no replies".
     */
    relayReachable: query.data?.relayReachable,
  };
}
