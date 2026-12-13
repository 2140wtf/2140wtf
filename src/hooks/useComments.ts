import { NKinds, NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { getParentEventId } from '@/lib/nostrEvents';
import { queryWithReachability } from '@/lib/relayQuery';
import { filterCommentSpamEvents } from '@/lib/feedUtils';

/** Max rounds of recursive fetching to avoid runaway loops. */
const MAX_FETCH_DEPTH = 5;

/** Deadline per comment read; the pool resolves partial/empty on timeout. */
const COMMENTS_TIMEOUT_MS = 5_000;

export function useComments(
  root: NostrEvent | URL | `#${string}` | undefined,
  limit?: number,
  options: { protectedPubkeys?: ReadonlySet<string> } = {},
) {
  const { nostr } = useNostr();
  const protectedPubkeys = options.protectedPubkeys;
  const protectedCount = protectedPubkeys?.size ?? 0;

  const query = useQuery({
    queryKey: ['nostr', 'comments', root instanceof URL ? root.toString() : typeof root === 'string' ? root : root?.id, limit, protectedCount],
    queryFn: async ({ signal }) => {
      if (!root) throw new Error('root is required');
      const limitFilter: Pick<NostrFilter, 'limit'> = {};
      if (typeof limit === 'number') {
        limitFilter.limit = limit;
      }

      const filters: NostrFilter[] = [];
      const isRegularEventRoot = typeof root !== 'string' && !(root instanceof URL) && !NKinds.addressable(root.kind) && !NKinds.replaceable(root.kind);

      if (typeof root === 'string') {
        filters.push({ kinds: [1111, 1244], '#I': [root], ...limitFilter });
      } else if (root instanceof URL) {
        filters.push({ kinds: [1111, 1244], '#I': [root.toString()], ...limitFilter });
      } else if (NKinds.addressable(root.kind)) {
        const d = root.tags.find(([name]) => name === 'd')?.[1] ?? '';
        filters.push({ kinds: [1111, 1244], '#A': [`${root.kind}:${root.pubkey}:${d}`], ...limitFilter });
        // BAO music interop (2140 Sessions / baocommunity/musicsessions):
        // timed comments are kind 1 events that reference the track by its
        // event id in an `e` tag (and/or the addressable coordinate in `a`).
        filters.push({ kinds: [1], '#e': [root.id], ...limitFilter });
        filters.push({ kinds: [1], '#a': [`${root.kind}:${root.pubkey}:${d}`], ...limitFilter });
      } else if (NKinds.replaceable(root.kind)) {
        filters.push({ kinds: [1111, 1244], '#A': [`${root.kind}:${root.pubkey}:`], ...limitFilter });
        filters.push({ kinds: [1], '#e': [root.id], ...limitFilter });
      } else {
        // Non-kind-1 roots (e.g. polls) may receive NIP-22 kind 1111 comments
        // or NIP-10 kind 1 replies from other clients. Fetch both conventions.
        filters.push({ kinds: [1111, 1244], '#E': [root.id], ...limitFilter });
        filters.push({ kinds: [1], '#e': [root.id], ...limitFilter });
      }

      // Query for comments that reference the root directly.
      const allEvents: NostrEvent[] = [];
      const seen = new Set<string>();
      let relayReachable = true;
      const addEvents = (incoming: NostrEvent[]) => {
        for (const e of incoming) {
          if (!seen.has(e.id)) {
            seen.add(e.id);
            allEvents.push(e);
          }
        }
      };

      const initialRead = await queryWithReachability(
        (readSignal) => nostr.query(filters, { signal: readSignal }),
        signal,
        COMMENTS_TIMEOUT_MS,
      );
      relayReachable = relayReachable && initialRead.relayReachable;
      addEvents(initialRead.data);

      // For regular event roots, kind 1 NIP-10 replies only tag their immediate
      // parent, not the thread root. Recursively chase newly discovered kind 1
      // IDs so nested Primal-style replies on polls are also loaded.
      if (isRegularEventRoot) {
        let idsToQuery = [root.id];
        for (let depth = 0; depth < MAX_FETCH_DEPTH && idsToQuery.length > 0; depth++) {
          const read = await queryWithReachability(
            (readSignal) =>
              nostr.query(
                [{ kinds: [1], '#e': idsToQuery, ...limitFilter }],
                { signal: readSignal },
              ),
            signal,
            COMMENTS_TIMEOUT_MS,
          );
          relayReachable = relayReachable && read.relayReachable;
          const replies = read.data;
          const newIds: string[] = [];
          for (const e of replies) {
            if (!seen.has(e.id)) {
              seen.add(e.id);
              allEvents.push(e);
              newIds.push(e.id);
            }
          }
          idsToQuery = newIds;
        }
      }

      // Helper function to get tag value
      const getTagValue = (event: NostrEvent, tagName: string): string | undefined => {
        const tag = event.tags.find(([name]) => name === tagName);
        return tag?.[1];
      };

      // Phishing replies and coordinated campaigns must not render just
      // because a thread queried them directly (feeds pre-filter, replies
      // don't). Apply the shared spam checks once, before building the tree.
      const visibleEvents = filterCommentSpamEvents(allEvents, undefined, {
        protectedPubkeys,
      });

      // Filter top-level comments (those with lowercase tag matching the root)
      const topLevelComments = visibleEvents.filter(comment => {
        if (typeof root === 'string') {
          return getTagValue(comment, 'i') === root;
        } else if (root instanceof URL) {
          return getTagValue(comment, 'i') === root.toString();
        } else if (NKinds.addressable(root.kind)) {
          const d = getTagValue(root, 'd') ?? '';
          // NIP-22 comments use `a`; 2140 Sessions' kind 1 comments use `e`
          // (the track event id). Accept both so the two clients share a thread.
          return getTagValue(comment, 'a') === `${root.kind}:${root.pubkey}:${d}`
            || getParentEventId(comment) === root.id;
        } else if (NKinds.replaceable(root.kind)) {
          return getTagValue(comment, 'a') === `${root.kind}:${root.pubkey}:`
            || getParentEventId(comment) === root.id;
        } else {
          return getParentEventId(comment) === root.id;
        }
      });

      // Index direct children once: O(n), and safe against malformed threads
      // whose `e` tags form a cycle. The old recursive walk had no visited set,
      // so a self-referencing reply hung the tab.
      const childrenByParent = new Map<string, NostrEvent[]>();
      for (const comment of visibleEvents) {
        const parentId = getParentEventId(comment);
        if (!parentId || parentId === comment.id) continue; // self-reply: drop the edge
        const children = childrenByParent.get(parentId);
        if (children) children.push(comment);
        else childrenByParent.set(parentId, [comment]);
      }
      for (const children of childrenByParent.values()) {
        children.sort((a, b) => a.created_at - b.created_at);
      }

      // Walk with a visited set and compute lazily, so even a fully cyclic
      // thread costs O(n) per requested comment and cannot recurse forever.
      const descendantsCache = new Map<string, NostrEvent[]>();
      const collectDescendants = (commentId: string): NostrEvent[] => {
        const cached = descendantsCache.get(commentId);
        if (cached) return [...cached];

        const result: NostrEvent[] = [];
        const visited = new Set<string>([commentId]);
        const stack = [...(childrenByParent.get(commentId) ?? [])];
        while (stack.length > 0) {
          const next = stack.pop();
          if (!next || visited.has(next.id)) continue;
          visited.add(next.id);
          result.push(next);
          const children = childrenByParent.get(next.id);
          if (children) stack.push(...children);
        }
        result.sort((a, b) => a.created_at - b.created_at);
        descendantsCache.set(commentId, result);
        return [...result];
      };

      // Sort top-level comments by creation time (newest first)
      const sortedTopLevel = topLevelComments.sort((a, b) => b.created_at - a.created_at);

      return {
        result: {
          allComments: visibleEvents,
          topLevelComments: sortedTopLevel,
          getDescendants: collectDescendants,
          getDirectReplies: (commentId: string) => [
            ...(childrenByParent.get(commentId) ?? []),
          ],
        },
        relayReachable,
      };
    },
    enabled: !!root,
  });

  return {
    ...query,
    /** The parsed comment tree (unchanged shape for existing callers). */
    data: query.data?.result,
    /**
     * Whether every comment read completed before its deadline. False with no
     * comments means the relays did not answer — not "no comments".
     */
    relayReachable: query.data?.relayReachable,
  };
}
