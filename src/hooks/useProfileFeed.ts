import { useNostr } from '@nostrify/react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useFeedSettings } from './useFeedSettings';
import { getEnabledFeedKinds } from '@/lib/extraKinds';
import {
  getPaginationCursor,
  shouldHideFeedEvent,
  buildFeedItems,
  dedupeFeedItems,
  type FeedItem,
} from '@/lib/feedUtils';
import { isReplyEvent } from '@/lib/nostrEvents';
import { APP_SEARCH_RELAYS } from '@/lib/appRelays';
import { queryWithReachability } from '@/lib/relayQuery';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

/** Extended FeedItem with pagination metadata. */
interface ProfileFeedPage {
  items: FeedItem[];
  /** The oldest timestamp from the raw relay query (before filtering) for pagination. */
  oldestQueryTimestamp: number;
  /** Number of raw events returned by the relay (before tab filtering). */
  rawCount: number;
  /** False when this page's read timed out before any relay answered. */
  relayReachable: boolean;
}

const PAGE_SIZE = 15;

/**
 * Over-fetch multiplier: we ask the relay for more events than `PAGE_SIZE`
 * to compensate for events that will be discarded by client-side tab
 * filtering (e.g. replies removed from the "posts" tab). This prevents
 * large time gaps in the visible feed.
 */
const OVER_FETCH_MULTIPLIER = 3;

/** Deadline for a custom tab-feed page; the pool resolves partial/empty on timeout. */
const TAB_FEED_TIMEOUT_MS = 10_000;

/** Deadline for a profile feed/likes page; the pool resolves partial/empty on timeout. */
const PROFILE_FEED_TIMEOUT_MS = 10_000;

export type ProfileTab = 'posts' | 'replies' | 'media' | 'likes' | 'wall' | 'badges';

/** Check if a feed item contains media (URLs in content). */
function hasMedia(item: FeedItem): boolean {
  return /https?:\/\/[^\s]+\.(jpg|jpeg|png|gif|webp|svg|mp4|webm|mov)(\?[^\s]*)?/i.test(item.event.content);
}

/** Filter feed items by the active tab. */
export function filterByTab(items: FeedItem[], tab: ProfileTab): FeedItem[] {
  switch (tab) {
    case 'posts':
      // Show posts without reply markers (including reposts, reactions, and zaps as overlays)
      return items.filter((item) => {
        const e = item.event;
        // Always show wrappers — they're activity, not authored content
        if (item.repostedBy || item.reactedBy || item.zappedBy || item.profileZapRecipient) return true;
        if (e.kind === 1111) return false; // Kind 1111 comments are always replies
        if (e.kind === 1) return !isReplyEvent(e); // Kind 1 without reply e-tags
        return !isReplyEvent(e); // Other kinds without reply e-tags
      });
    case 'replies':
      return items;
    case 'media':
      return items.filter((item) => hasMedia(item));
    default:
      return items;
  }
}

/**
 * Return the subset of enabled kinds appropriate for the active profile tab.
 * For "posts" we exclude kind 1111 (always filtered out as comments).
 * For "replies" we include everything.
 */
function getKindsForTab(allKinds: number[], tab: ProfileTab): number[] {
  switch (tab) {
    case 'posts':
      // Exclude kind 1111 — comments are always hidden on the posts tab
      return allKinds.filter((k) => k !== 1111);
    case 'replies':
    default:
      return allKinds;
  }
}

/**
 * Infinite-scroll hook for profile posts/replies/media.
 * Fetches paginated events for a given pubkey and tab.
 *
 * The active tab is used to narrow the relay query to only relevant kinds
 * and to over-fetch, compensating for events discarded by client-side
 * filtering (e.g. reply events on the "posts" tab).
 */
export function useProfileFeed(pubkey: string | undefined, activeTab: ProfileTab, enabled = true, kindsOverride?: number[]) {
  const { nostr } = useNostr();
  const queryClient = useQueryClient();
  const { feedSettings } = useFeedSettings();

  const allKinds = kindsOverride ?? getEnabledFeedKinds(feedSettings);
  const profileKinds = getKindsForTab(allKinds, activeTab);
  const kindsKey = [...profileKinds].sort().join(',');

  return useInfiniteQuery<ProfileFeedPage, Error>({
    queryKey: ['profile-feed', pubkey ?? '', kindsKey, activeTab],
    queryFn: async ({ pageParam, signal }) => {
      if (!pubkey) return { items: [], oldestQueryTimestamp: Math.floor(Date.now() / 1000), rawCount: 0, relayReachable: true };

      // Tight timeout: relays that answer fast define the page. A 30s
      // ceiling meant a single slow relay held the whole query hostage.
      const now = Math.floor(Date.now() / 1000);

      /** Seed the `['event', id]` query cache with events we already have in hand. */
      function cacheEvents(items: FeedItem[]): void {
        for (const { event } of items) {
          if (!queryClient.getQueryData(['event', event.id])) {
            queryClient.setQueryData(['event', event.id], event);
          }
        }
      }

      // Over-fetch to compensate for client-side filtering (e.g. replies
      // discarded from the "posts" tab). This prevents the pagination
      // cursor from jumping over time ranges that contain visible posts.
      const fetchLimit = PAGE_SIZE * OVER_FETCH_MULTIPLIER;

      const feedFilter: Record<string, unknown> = {
        kinds: profileKinds,
        authors: [pubkey],
        limit: fetchLimit,
      };
      if (pageParam) {
        feedFilter.until = pageParam;
      }

      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [feedFilter] as { kinds: number[]; authors: string[]; limit: number; until?: number }[],
            { signal: readSignal },
          ),
        signal,
        PROFILE_FEED_TIMEOUT_MS,
      );
      const events = read.data;

      // Track oldest timestamp from the raw query (before tab filtering/dedup) for pagination.
      // getPaginationCursor ignores outliers from out-of-sync relays to prevent cursor jumps.
      const validEvents = events.filter((ev) => ev.created_at <= now);
      const oldestQueryTimestamp = getPaginationCursor(validEvents);

      // Drop events the feed layer wants hidden (deprecated kind 30000 follow sets,
      // empty emoji packs). NoteCard would return
      // null anyway, but filtering here avoids wasted mounts and keeps the profile
      // feed consistent with the home feed (Feed.tsx uses the same helper).
      const visibleEvents = validEvents.filter((ev) => !shouldHideFeedEvent(ev));

      // Unwrap reposts / reactions / zaps so the target event renders
      // with the wrapper as an overlay header — same pipeline as useFeed.
      const postSignal = AbortSignal.any([signal, AbortSignal.timeout(PROFILE_FEED_TIMEOUT_MS)]);
      const items = await buildFeedItems(visibleEvents, nostr, postSignal);
      const sorted = dedupeFeedItems(items);

      // Seed event cache so post detail views resolve instantly
      cacheEvents(sorted);

      return { items: sorted, oldestQueryTimestamp, rawCount: validEvents.length, relayReachable: read.relayReachable };
    },
    getNextPageParam: (lastPage) => {
      // Use rawCount (pre-filter) to decide if there are more events on the relay.
      // Tab filtering may discard all items from a page, but that doesn't mean
      // the relay is exhausted.
      if (lastPage.rawCount === 0) return undefined;
      return lastPage.oldestQueryTimestamp - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled: !!pubkey && enabled,
    staleTime: 5 * 60 * 1000,
    // Cached profiles re-render instantly on revisit; a slow relay no longer
    // forces a skeleton replay after the first successful load.
    gcTime: 30 * 60 * 1000,
  });
}

/** Result from the likes query, including the cursor for pagination. */
interface LikesPage {
  events: NostrEvent[];
  /** The `created_at` of the oldest reaction in this page (used for cursor-based pagination). */
  oldestReactionTimestamp: number | undefined;
  /** False when either read in this page timed out before any relay answered. */
  relayReachable: boolean;
}

/**
 * Infinite-scroll hook for a profile's liked events.
 * Paginates through kind 7 reactions, then resolves the liked events.
 */
export function useProfileLikes(pubkey: string | undefined, active: boolean) {
  const { nostr } = useNostr();

  return useInfiniteQuery<LikesPage, Error>({
    queryKey: ['profile-likes-infinite', pubkey ?? ''],
    queryFn: async ({ pageParam, signal }) => {
      if (!pubkey) return { events: [], oldestReactionTimestamp: undefined, relayReachable: true };

      const filter: Record<string, unknown> = {
        kinds: [7],
        authors: [pubkey],
        limit: PAGE_SIZE,
      };
      if (pageParam) {
        filter.until = pageParam;
      }

      const reactionsRead = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [filter as { kinds: number[]; authors: string[]; limit: number; until?: number }],
            { signal: readSignal },
          ),
        signal,
        PROFILE_FEED_TIMEOUT_MS,
      );
      const reactions = reactionsRead.data;

      if (reactions.length === 0) {
        return {
          events: [],
          oldestReactionTimestamp: undefined,
          relayReachable: reactionsRead.relayReachable,
        };
      }

      // Sort reactions newest → oldest
      const sortedReactions = reactions.sort((a, b) => b.created_at - a.created_at);
      const oldestReactionTimestamp = sortedReactions[sortedReactions.length - 1].created_at;

      // Extract the liked event IDs, preserving order
      const likedIds: string[] = [];
      for (const r of sortedReactions) {
        const id = r.tags.findLast(([n]) => n === 'e')?.[1];
        if (id && !likedIds.includes(id)) {
          likedIds.push(id);
        }
      }

      if (likedIds.length === 0) {
        return {
          events: [],
          oldestReactionTimestamp,
          relayReachable: reactionsRead.relayReachable,
        };
      }

      // Fetch the original events
      const eventsRead = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [{ ids: likedIds, limit: likedIds.length }],
            { signal: readSignal },
          ),
        signal,
        PROFILE_FEED_TIMEOUT_MS,
      );
      const events = eventsRead.data;

      // Sort by the reaction order (preserves the "liked at" timeline)
      const idOrder = new Map(likedIds.map((id, i) => [id, i]));
      const sorted = events.sort((a, b) => (idOrder.get(a.id) ?? 999) - (idOrder.get(b.id) ?? 999));

      return {
        events: sorted,
        oldestReactionTimestamp,
        relayReachable: reactionsRead.relayReachable && eventsRead.relayReachable,
      };
    },
    getNextPageParam: (lastPage) => {
      if (lastPage.events.length === 0 || lastPage.oldestReactionTimestamp === undefined) {
        return undefined;
      }
      // Continue pagination from just before the oldest reaction
      return lastPage.oldestReactionTimestamp - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled: !!pubkey && active,
    staleTime: 30 * 1000,
  });
}

/** Page result for a custom tab feed query. */
interface TabFeedPage {
  items: FeedItem[];
  oldestQueryTimestamp: number;
  rawCount: number;
  /** The limit used for the relay query — compared against rawCount to detect exhaustion. */
  fetchLimit: number;
  /** False when the page read timed out before any relay answered. */
  relayReachable: boolean;
}

/**
 * Infinite-scroll hook for a custom profile tab.
 *
 * Accepts a resolved NostrFilter (after variable substitution) and paginates
 * through matching events using timestamp-based cursors — exactly like
 * `useProfileFeed`, but with arbitrary filter parameters (kinds, authors,
 * NIP-50 search, etc.).
 *
 * @param filter - The fully-resolved Nostr filter. May include `search` for NIP-50 queries.
 * @param tabKey - A stable string key used to namespace the query cache (e.g. the tab label).
 * @param enabled - Whether to start fetching (set to false while the filter is still resolving).
 */
export function useTabFeed(
  filter: NostrFilter | null,
  tabKey: string,
  enabled = true,
) {
  const { nostr } = useNostr();
  const { feedSettings } = useFeedSettings();

  const defaultKinds = getEnabledFeedKinds(feedSettings);
  const defaultKindsKey = [...defaultKinds].sort().join(',');

  // Stable string keys for query cache invalidation
  const kindsKey = filter?.kinds ? [...filter.kinds].sort().join(',') : defaultKindsKey;
  const authorsKey = filter?.authors ? [...filter.authors].sort().join(',') : '';
  const searchKey = filter?.search ?? '';

  return useInfiniteQuery<TabFeedPage, Error>({
    queryKey: ['tab-feed', tabKey, kindsKey, authorsKey, searchKey],
    queryFn: async ({ pageParam, signal }) => {
      if (!filter) return { items: [], oldestQueryTimestamp: Math.floor(Date.now() / 1000), rawCount: 0, fetchLimit: PAGE_SIZE, relayReachable: true };

      // Tight timeout: relays that answer fast define the page. A 30s
      // ceiling meant a single slow relay held the whole query hostage.
      const now = Math.floor(Date.now() / 1000);

      const kinds = (filter.kinds && filter.kinds.length > 0) ? filter.kinds : defaultKinds;

      const queryFilter: Record<string, unknown> = {
        ...filter,
        kinds,
        limit: PAGE_SIZE,
      };

      // Pagination cursor overrides any caller-supplied `until`.
      if (pageParam) {
        queryFilter.until = pageParam;
      } else if (filter.until === undefined) {
        delete queryFilter.until;
      }

      // The caller-supplied limit is only a hint; we always page at PAGE_SIZE.
      if (queryFilter.limit !== PAGE_SIZE) {
        queryFilter.limit = PAGE_SIZE;
      }

      const read = await queryWithReachability(
        (readSignal) => filter.search
          ? nostr.group(APP_SEARCH_RELAYS).query(
              [queryFilter as NostrFilter],
              { signal: readSignal },
            )
          : nostr.query(
              [queryFilter as NostrFilter],
              { signal: readSignal },
            ),
        signal,
        TAB_FEED_TIMEOUT_MS,
      );
      const allEvents = read.data;
      const recent = allEvents.filter((ev) => ev.created_at <= now);
      // Phishing-link posts are dropped before items are built; pagination still
      // uses the raw page so a filtered page cannot stall the cursor.
      const validEvents = recent.filter((ev) => !shouldHideFeedEvent(ev));
      const oldestQueryTimestamp = getPaginationCursor(recent);

      // Unwrap reposts / reactions / zaps the same way the home and profile
      // feeds do, so kind 7 / 9735 events render as overlay headers on the
      // target post rather than as standalone activity cards. Bounded by the
      // same deadline as the page read so a slow wrapper lookup cannot hang.
      const postSignal = AbortSignal.any([signal, AbortSignal.timeout(TAB_FEED_TIMEOUT_MS)]);
      const items = await buildFeedItems(validEvents, nostr, postSignal);
      const sorted = dedupeFeedItems(items);
      return {
        items: sorted,
        oldestQueryTimestamp,
        rawCount: recent.length,
        fetchLimit: PAGE_SIZE,
        relayReachable: read.relayReachable,
      };
    },
    getNextPageParam: (lastPage) => {
      // Relay exhausted: returned fewer events than requested.
      if (lastPage.rawCount < lastPage.fetchLimit) return undefined;
      return lastPage.oldestQueryTimestamp - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled: enabled && !!filter,
    staleTime: 30 * 1000,
  });
}
