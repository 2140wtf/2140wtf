import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { NostrFilter, NostrEvent } from '@nostrify/nostrify';
import { useFollowList } from '@/hooks/useFollowActions';
import { useMutedAuthorFilter } from '@/hooks/useMutedAuthorFilter';
import { querySearchRelays, queryWithReachability } from '@/lib/relayQuery';
import type { MusicSort, MusicScope } from '@/components/music/MusicSortFilterBar';

const PAGE_SIZE = 20;

/** Deadline for one music-feed page; the pool resolves empty on timeout. */
const MUSIC_PAGE_TIMEOUT_MS = 10_000;

export interface MusicFeedPage {
  events: NostrEvent[];
  /** False when neither the sorted read nor its chronological fallback answered. */
  relayReachable: boolean;
}

interface UseMusicFeedOptions {
  /** The event kind to query. */
  kind: number;
  /** Sort mode: hot, top, or new. */
  sort: MusicSort;
  /** Scope: global or following. */
  scope: MusicScope;
  /** Optional genre tag for relay-level `#t` filtering. */
  genre?: string | null;
  /** Whether the query should run (default: true). */
  enabled?: boolean;
}

/**
 * Infinite-scroll music feed with sort and scope filtering.
 *
 * - **Sort**: Maps to 2140.wtf NIP-50 search extensions (`sort:hot`, `sort:top`,
 *   or chronological for `new`).
 * - **Scope**: `global` queries all authors; `following` restricts to the
 *   current user's kind 3 follow list (minus any muted pubkeys).
 *
 * Hot and Top sorts query the 2140.wtf relay (NIP-50 required).
 * New sort queries the default relay pool (standard chronological).
 *
 * Pagination uses `until`-based cursor on `created_at`.
 */
export function useMusicFeed({ kind, sort, scope, genre, enabled = true }: UseMusicFeedOptions) {
  const { nostr } = useNostr();
  const { data: followData } = useFollowList();
  const followPubkeys = followData?.pubkeys;
  const { excludeMuted, mutedKey } = useMutedAuthorFilter();

  // Following scope: filter out muted pubkeys before building the authors list.
  // Memoized so the array identity is stable across renders that don't change
  // the follow or mute lists.
  const followingAuthors = useMemo(() => {
    if (scope !== 'following' || !followPubkeys || followPubkeys.length === 0) {
      return undefined;
    }
    const filtered = excludeMuted(followPubkeys);
    return filtered.length > 0 ? filtered : undefined;
  }, [scope, followPubkeys, excludeMuted]);

  // Following scope requires a loaded follow list with at least one non-muted author
  const isFollowsReady = scope !== 'following' || (followingAuthors && followingAuthors.length > 0);

  const queryKey = ['music-feed', kind, sort, scope, genre ?? '', scope === 'following' ? followPubkeys?.join(',') ?? '' : '', mutedKey] as const;

  return useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam, signal }: { pageParam: number | undefined; signal: AbortSignal }) => {
      const filter: NostrFilter & { search?: string } = {
        kinds: [kind],
        limit: PAGE_SIZE,
      };

      if (pageParam) {
        filter.until = pageParam;
      }

      // Scope: restrict to followed authors (minus muted)
      if (scope === 'following' && followingAuthors && followingAuthors.length > 0) {
        filter.authors = followingAuthors;
      }

      // Genre: relay-level tag filtering
      if (genre) {
        filter['#t'] = [genre];
      }

      // Sort: add NIP-50 search extension for hot/top
      if (sort === 'hot') {
        filter.search = 'sort:hot';
      } else if (sort === 'top') {
        filter.search = 'sort:top';
      }

      // Hot/top need the NIP-50 search relays (queried per relay so a fast
      // relay that ignores search cannot short-circuit the grouped read);
      // new uses the default pool.
      const read = sort === 'new'
        ? await queryWithReachability(
            (readSignal) => nostr.query([filter], { signal: readSignal }),
            signal,
            MUSIC_PAGE_TIMEOUT_MS,
          )
        : await querySearchRelays(nostr, [filter], signal, MUSIC_PAGE_TIMEOUT_MS);

      // Fallback: if hot/top returned nothing (relay may lack engagement data
      // for these kinds), retry chronologically from the default pool.
      if (read.data.length === 0 && sort !== 'new') {
        const { search: _, ...fallbackFilter } = filter;
        const fallback = await queryWithReachability(
          (readSignal) => nostr.query([fallbackFilter as NostrFilter], { signal: readSignal }),
          signal,
          MUSIC_PAGE_TIMEOUT_MS,
        );
        return {
          events: fallback.data,
          // Both reads must have answered for an empty fallback to be a real
          // empty: the sorted read found nothing and the chronological one
          // timed out still leaves the catalogue unknown.
          relayReachable: read.relayReachable && fallback.relayReachable,
        };
      }

      return { events: read.data, relayReachable: read.relayReachable };
    },
    getNextPageParam: (lastPage) => {
      if (lastPage.events.length < PAGE_SIZE) return undefined;
      return lastPage.events[lastPage.events.length - 1].created_at - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled: enabled && !!isFollowsReady,
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}
