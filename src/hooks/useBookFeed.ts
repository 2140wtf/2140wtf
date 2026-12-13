import { useNostr } from '@nostrify/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useCurrentUser } from './useCurrentUser';
import { useFollowList } from './useFollowActions';
import { useMutedAuthorFilter } from './useMutedAuthorFilter';
import { queryWithReachability } from '@/lib/relayQuery';
import { BOOKSTR_KINDS, isBookEvent } from '@/lib/bookstr';
import { filterCommentSpamEvents } from '@/lib/feedUtils';

const PAGE_SIZE = 20;
const READ_TIMEOUT_MS = 5000;

/** One page of the book feed, flagged with whether a relay actually answered. */
export interface BookFeedPage {
  events: NostrEvent[];
  /** False when the page's read hit its deadline before any relay answered. */
  relayReachable: boolean;
}

/** Hook to fetch a feed of book-related Nostr events with infinite scroll and follows/global tabs. */
export function useBookFeed(tab: 'follows' | 'global' = 'global') {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { data: followData } = useFollowList();
  const followList = followData?.pubkeys;
  const { excludeMuted, mutedKey } = useMutedAuthorFilter();

  // For follows tab, wait until follow list is loaded
  const followsReady = tab !== 'follows' || (!!user && followList !== undefined);

  return useInfiniteQuery<BookFeedPage, Error>({
    queryKey: ['book-feed', tab, user?.pubkey ?? '', followList?.length ?? 0, mutedKey],
    queryFn: async ({ pageParam, signal }) => {
      const baseUntil = pageParam as number | undefined;

      // For follows tab, build the authors list (excluding muted pubkeys)
      let authors: string[] | undefined;
      if (tab === 'follows' && user && followList) {
        const filtered = excludeMuted(followList);
        authors = filtered.length > 0 ? [...filtered, user.pubkey] : [user.pubkey];
      }

      // Build filters — query multiple filters in one request for efficiency
      const filters: NostrFilter[] = [];
      const shared: Partial<NostrFilter> = {
        limit: PAGE_SIZE,
        ...(baseUntil ? { until: baseUntil } : {}),
        ...(authors ? { authors } : {}),
      };

      // 1. Book reviews (kind 31985)
      filters.push({ kinds: [BOOKSTR_KINDS.BOOK_REVIEW], ...shared });
      // 2. Kind 1 posts tagged with #bookstr
      filters.push({ kinds: [1], '#t': ['bookstr'], ...shared });
      // 3. Kind 1 posts with ISBN references (#k: isbn)
      filters.push({ kinds: [1], '#k': ['isbn'], ...shared });
      // 4. Kind 1111 comments on books (#K: isbn)
      filters.push({ kinds: [1111], '#K': ['isbn'], ...shared });

      const read = await queryWithReachability(
        (readSignal) => nostr.query(filters, { signal: readSignal }),
        signal,
        READ_TIMEOUT_MS,
      );

      // Filter for book-related events, deduplicate, and sort. Reviews and
      // comments are queried directly, so phishing/coordinated spam is dropped
      // here rather than relying on a feed-level filter.
      const seen = new Set<string>();
      const bookEvents = filterCommentSpamEvents(read.data.filter(isBookEvent))
        .filter((event) => {
          if (seen.has(event.id)) return false;
          seen.add(event.id);
          return true;
        })
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, PAGE_SIZE);

      return { events: bookEvents, relayReachable: read.relayReachable };
    },
    getNextPageParam: (lastPage) => {
      if (lastPage.events.length === 0) return undefined;
      return lastPage.events[lastPage.events.length - 1].created_at - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled: followsReady,
    staleTime: 2 * 60 * 1000, // 2 minutes
  });
}
