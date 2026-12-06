import { useMemo } from 'react';
import { useNostr } from '@nostrify/react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNip85EventStats, useNip85AddrStats, getNip85Addr } from '@/hooks/useNip85Stats';
import { type ResolvedEmoji } from '@/lib/customEmoji';
import { APP_SEARCH_RELAYS } from '@/lib/appRelays';
import { isMastodonBridgeEvent, shouldHideFeedEvent } from '@/lib/feedUtils';
import { queryWithReachability, type RelayReadResult } from '@/lib/relayQuery';
import { useAppContext } from '@/hooks/useAppContext';

export interface TrendingTag {
  tag: string;
  /** Number of distinct accounts that used this hashtag. */
  accounts: number;
  /** Total uses of this hashtag. */
  uses: number;
}

export interface TrendingTagsResult {
  tags: TrendingTag[];
  /** created_at of the label event, used to align sparkline day boundaries. */
  labelCreatedAt: number;
  /** False when the label read timed out before any relay answered. */
  relayReachable: boolean;
}

/** Promotional altcoin tags that are not useful trends for this Bitcoin client. */
const BLOCKED_TREND_TAGS = new Set([
  'ada', 'altcoin', 'altcoins', 'avax', 'avalanche', 'binance', 'bitcoincash', 'bnb',
  'cardano', 'chainlink', 'crypto', 'cryptocurrency', 'defi', 'doge',
  'dogecoin', 'eth', 'ethereum', 'link', 'matic', 'memecoin', 'memecoins',
  'nft', 'nfts', 'polygon', 'ripple', 'shitcoin', 'shitcoins', 'sol',
  'solana', 'sui', 'tron', 'web3', 'xrp',
]);

export function filterRealTrendingTags(tags: TrendingTag[]): TrendingTag[] {
  return tags.filter(({ tag }) => !BLOCKED_TREND_TAGS.has(tag.trim().replace(/^#/, '').toLowerCase()));
}

export function isBlockedTrendEvent(event: NostrEvent): boolean {
  return event.tags.some(([name, value]) =>
    name === 't' && typeof value === 'string' && BLOCKED_TREND_TAGS.has(value.trim().replace(/^#/, '').toLowerCase()),
  );
}

/** Relays may return the same event more than once; React lists need stable unique IDs. */
export function uniqueTrendEvents(events: NostrEvent[]): NostrEvent[] {
  const seen = new Set<string>();
  return events.filter((event) => {
    if (seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
}

/**
 * Fetches trending hashtags from 2140.wtf relays via kind 1985 label events.
 * These are published with L: "pub.ditto.trends" and l: "#t", "pub.ditto.trends".
 * Each label event contains `t` tags with the trending hashtags.
 */
export function useTrendingTags(enabled = true) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const statsPubkey = config.nip85StatsPubkey;

  const query = useQuery<TrendingTagsResult>({
    queryKey: ['trending-tags', statsPubkey],
    queryFn: async ({ signal }) => {
      if (!statsPubkey) return { tags: [], labelCreatedAt: 0, relayReachable: true };

      const appRelays = nostr.group(APP_SEARCH_RELAYS);
      const read = await queryWithReachability(
        (readSignal) => appRelays.query(
          [{
            kinds: [1985],
            authors: [statsPubkey],
            '#L': ['pub.ditto.trends'],
            '#l': ['#t'],
            limit: 1,
          }],
          { signal: readSignal },
        ),
        signal,
        10_000,
      );
      const events = read.data;

      if (events.length === 0) {
        return { tags: [], labelCreatedAt: 0, relayReachable: read.relayReachable };
      }

      // The label event contains `t` tags for each trending hashtag.
      // Tag format: ['t', hashtag, '', accounts, uses]
      // index 3 = distinct accounts using the hashtag
      // index 4 = total uses of the hashtag
      const tTags = events[0].tags.filter(([name]) => name === 't');
      return {
        tags: filterRealTrendingTags(tTags.map(([, tag, , rawAccounts, rawUses]) => ({
          tag: tag.toLowerCase(),
          accounts: parseInt(rawAccounts || '0', 10),
          uses: parseInt(rawUses || '0', 10),
        }))),
        labelCreatedAt: events[0].created_at,
        relayReachable: read.relayReachable,
      };
    },
    enabled: enabled && !!statsPubkey,
    staleTime: 5 * 60 * 1000,
  });

  return {
    ...query,
    /** False when the label read timed out before any relay answered. */
    relayReachable: query.data?.relayReachable ?? true,
  };
}

/**
 * Fetches trending event IDs from 2140.wtf relays via kind 1985 label events,
 * then fetches the actual events.
 */
export function useTrendingPosts(enabled = true) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const statsPubkey = config.nip85StatsPubkey;

  return useQuery<NostrEvent[]>({
    queryKey: ['trending-posts', statsPubkey],
    queryFn: async ({ signal }) => {
      if (!statsPubkey) return [];

      const appRelays = nostr.group(APP_SEARCH_RELAYS);
      const labelEvents = await appRelays.query(
        [{
          kinds: [1985],
          authors: [statsPubkey],
          '#L': ['pub.ditto.trends'],
          '#l': ['#e'],
          limit: 1,
        }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) },
      );

      if (labelEvents.length === 0) return [];

      // Extract event IDs from `e` tags
      const eventIds = labelEvents[0].tags
        .filter(([name]) => name === 'e')
        .map(([, id]) => id)
        .filter(Boolean);

      if (eventIds.length === 0) return [];

      // Fetch the actual events
      const events = await nostr.query(
        [{ ids: eventIds.slice(0, 10), limit: 10 }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) },
      );

      // Sort by the order they appeared in the label event (first = most trending)
      const idOrder = new Map(eventIds.map((id, i) => [id, i]));
      return uniqueTrendEvents(events)
        .sort((a, b) => (idOrder.get(a.id) ?? 999) - (idOrder.get(b.id) ?? 999))
        .filter((event) => !isMastodonBridgeEvent(event) && !shouldHideFeedEvent(event) && !isBlockedTrendEvent(event));
    },
    enabled: enabled && !!statsPubkey,
    staleTime: 5 * 60 * 1000,
  });
}

export type SortMode = 'hot' | 'rising' | 'controversial';

/**
 * Fetches sorted posts from 2140.wtf relays using NIP-50 search extensions.
 * Supports sort:hot, sort:rising, sort:controversial.
 */
export function useSortedPosts(sort: SortMode, limit = 5, enabled = true) {
  const { nostr } = useNostr();

  const query = useQuery<RelayReadResult<NostrEvent>>({
    queryKey: ['sorted-posts', sort, limit],
    queryFn: async ({ signal }) => {
      const appRelays = nostr.group(APP_SEARCH_RELAYS);
      const read = await queryWithReachability(
        (readSignal) => appRelays.query(
          [{ kinds: [1], search: `sort:${sort} protocol:nostr`, limit }],
          { signal: readSignal },
        ),
        signal,
        10_000,
      );
      return {
        data: uniqueTrendEvents(read.data).filter((event) => !isMastodonBridgeEvent(event) && !shouldHideFeedEvent(event) && !isBlockedTrendEvent(event)),
        relayReachable: read.relayReachable,
      };
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  });

  return {
    ...query,
    data: query.data?.data,
    /** False when the read timed out before any relay answered. */
    relayReachable: query.data?.relayReachable ?? true,
  };
}

const SORTED_PAGE_SIZE = 20;

/** One page of the sorted trends feed, with its reachability flag. */
export interface SortedFeedPage {
  events: NostrEvent[];
  /** False when the page's read timed out before any relay answered. */
  relayReachable: boolean;
}

/**
 * Fetches sorted posts with infinite scroll pagination.
 * Uses NIP-50 search extensions with `until`-based cursor pagination
 * against 2140.wtf relays.
 */
export function useInfiniteSortedPosts(sort: SortMode, enabled = true) {
  const { nostr } = useNostr();

  return useInfiniteQuery<SortedFeedPage, Error>({
    queryKey: ['infinite-sorted-posts', sort],
    queryFn: async ({ pageParam, signal }) => {
      const appRelays = nostr.group(APP_SEARCH_RELAYS);
      const filter: Record<string, unknown> = {
        kinds: [1],
        search: `sort:${sort} protocol:nostr`,
        limit: SORTED_PAGE_SIZE,
      };
      if (pageParam) {
        filter.until = pageParam;
      }

      const read = await queryWithReachability(
        (readSignal) => appRelays.query(
          [filter as { kinds: number[]; search: string; limit: number; until?: number }],
          { signal: readSignal },
        ),
        signal,
        10_000,
      );
      return {
        events: read.data.filter((event) => !isMastodonBridgeEvent(event) && !shouldHideFeedEvent(event) && !isBlockedTrendEvent(event)),
        relayReachable: read.relayReachable,
      };
    },
    getNextPageParam: (lastPage) => {
      if (lastPage.events.length === 0) return undefined;
      const oldest = lastPage.events[lastPage.events.length - 1].created_at;
      return oldest - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

/**
 * One page of the hot feed. `relayReachable` is false when the page's read hit
 * its deadline before any relay answered — callers must not render that as a
 * genuine "nothing here" result.
 */
export interface HotFeedPage {
  events: NostrEvent[];
  relayReachable: boolean;
}

/**
 * Fetches hot-sorted events for specific kinds with infinite scroll.
 * Uses NIP-50 search extension `sort:hot` against 2140.wtf relays.
 *
 * `extraFilters` allows appending additional filter objects to the REQ,
 * useful when some kinds need tag constraints (e.g. mini-apps need `#m`).
 */
export function useInfiniteHotFeed(
  kinds: number[],
  enabled = true,
  limit = SORTED_PAGE_SIZE,
  extraFilters?: Record<string, unknown>[],
) {
  const { nostr } = useNostr();
  const extraKey = extraFilters ? JSON.stringify(extraFilters) : '';

  return useInfiniteQuery<HotFeedPage, Error>({
    queryKey: ['infinite-hot-feed', kinds.join(','), limit, extraKey],
    queryFn: async ({ pageParam, signal }) => {
      const appRelays = nostr.group(APP_SEARCH_RELAYS);

      const base: Record<string, unknown> = {
        search: 'sort:hot protocol:nostr',
        limit,
      };
      if (pageParam) base.until = pageParam;

      // Primary filter for the main kinds list
      const filters: Record<string, unknown>[] = [{ ...base, kinds }];

      // Append extra filters (each gets the same sort/pagination params)
      if (extraFilters) {
        for (const extra of extraFilters) {
          filters.push({ ...base, ...extra });
        }
      }

      const read = await queryWithReachability(
        (readSignal) =>
          appRelays.query(
            filters as { kinds: number[]; search: string; limit: number; until?: number }[],
            { signal: readSignal },
          ),
        signal,
        10_000,
      );
      return {
        events: read.data.filter((event) => !isMastodonBridgeEvent(event) && !shouldHideFeedEvent(event)),
        relayReachable: read.relayReachable,
      };
    },
    getNextPageParam: (lastPage) => {
      if (lastPage.events.length === 0) return undefined;
      return lastPage.events[lastPage.events.length - 1].created_at - 1;
    },
    initialPageParam: undefined as number | undefined,
    enabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    placeholderData: (prev) => prev,
  });
}

/** Fetches the latest kind 0 profiles seen on the relay. */
export function useLatestAccounts(enabled = true) {
  const { nostr } = useNostr();

  return useQuery<NostrEvent[]>({
    queryKey: ['latest-accounts'],
    queryFn: async ({ signal }) => {
      const events = await nostr.query(
        [{ kinds: [0], limit: 5 }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) },
      );
      return events.sort((a, b) => b.created_at - a.created_at).slice(0, 5);
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

/** The stats shape returned by useEventStats. */
export interface EventStats {
  replies: number;
  reposts: number;
  quotes: number;
  reactions: number;
  zapAmount: number;
  zapCount: number;
  reactionEmojis: ResolvedEmoji[];
}

const EMPTY_STATS: EventStats = { replies: 0, reposts: 0, quotes: 0, reactions: 0, zapAmount: 0, zapCount: 0, reactionEmojis: [] };

/**
 * Counts engagement (replies, reposts, quotes, reactions, zaps) for a given event.
 * For addressable events (kinds 30000-39999 + 0, 3), uses NIP-85 kind 30384 (addr stats).
 * For regular events, uses NIP-85 kind 30383 (event stats).
 *
 * Returns a shape compatible with useQuery ({ data, isLoading }) by transforming
 * the underlying NIP-85 query data via useMemo.
 */
export function useEventStats(eventId: string | undefined, event?: NostrEvent) {
  const addr = event ? getNip85Addr(event) : undefined;
  const nip85 = useNip85EventStats(addr ? undefined : eventId);
  const nip85Addr = useNip85AddrStats(addr);

  const source = addr ? nip85Addr : nip85;

  const data = useMemo<EventStats>(() => {
    if (!source.data) return EMPTY_STATS;
    return {
      replies: source.data.commentCount,
      reposts: source.data.repostCount,
      quotes: 0,
      reactions: source.data.reactionCount,
      zapAmount: source.data.zapAmount,
      zapCount: source.data.zapCount,
      reactionEmojis: [],
    };
  }, [source.data]);

  return { data, isLoading: source.isLoading };
}

/** Number of days of history for sparkline charts. */
const SPARKLINE_DAYS = 7;

/**
 * Returns UTC-midnight-aligned day boundaries for the 7 days ending at the
 * given reference timestamp (in seconds), oldest first — matching the server's
 * generateDateRange logic in lib/time.ts.
 */
function generateSparklineDays(refTimestampSecs: number): { since: number; until: number }[] {
  // Strip to UTC midnight of the reference date
  const refDate = new Date(refTimestampSecs * 1000);
  const midnight = Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate());

  const days: { since: number; until: number }[] = [];
  for (let i = SPARKLINE_DAYS - 1; i >= 0; i--) {
    const since = Math.floor((midnight - i * 86400_000) / 1000);
    const until = Math.floor((midnight - i * 86400_000 + 86400_000) / 1000);
    days.push({ since, until });
  }
  return days;
}

/**
 * Fetches sparkline data for multiple hashtags from kind 1985 label events
 * published by 2140.wtf relays. Returns a map of tag → number[] where each
 * number is the `uses` count for that UTC calendar day (7 days of history,
 * oldest first).
 *
 * Mirrors the server's getTrendingTags logic: uses UTC-midnight day boundaries
 * derived from the most-recent label event's created_at, and filters each
 * per-day query by the specific hashtag (`#t`) so only label events that
 * mention that tag are returned.
 *
 * @param labelCreatedAt - created_at from the useTrendingTags label event,
 *   used to align day boundaries without an extra round-trip.
 */
export function useTagSparklines(tags: string[], labelCreatedAt: number, enabled = true) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const statsPubkey = config.nip85StatsPubkey;

  const sortedTags = [...new Set(tags.map((t) => t.toLowerCase()))].sort();

  return useQuery<Map<string, number[]>>({
    queryKey: ['tag-sparklines', sortedTags.join(','), labelCreatedAt, statsPubkey],
    queryFn: async ({ signal }) => {
      if (sortedTags.length === 0 || !labelCreatedAt || !statsPubkey) return new Map();

      const appRelays = nostr.group(APP_SEARCH_RELAYS);

      // Generate UTC-midnight-aligned day boundaries from the label's created_at
      const days = generateSparklineDays(labelCreatedAt);

      // Initialise empty buckets for every tag
      const sparkMap = new Map<string, number[]>();
      for (const tag of sortedTags) {
        sparkMap.set(tag, new Array(SPARKLINE_DAYS).fill(0));
      }

      // Trends is not critical — defer with requestIdleCallback when available,
      // falling back to setTimeout so the query works in Safari / test environments.
      await new Promise((resolve) => {
        if (typeof requestIdleCallback === 'function') {
          requestIdleCallback(resolve, { timeout: 10000 });
        } else {
          setTimeout(resolve, 0);
        }
      });

      // Build one filter per tag×day and send them all in a single REQ.
      // Each filter is narrow enough (since/until + #t) that the relay returns
      // at most 1 event per filter; we then sort results into buckets client-side.
      const filters = sortedTags.flatMap((tag) =>
        days.map(({ since, until }) => ({
          kinds: [1985],
          authors: [statsPubkey],
          '#L': ['pub.ditto.trends'],
          '#l': ['#t'],
          '#t': [tag],
          since,
          until,
          limit: 1,
        })),
      );

      const allEvents = await appRelays.query(
        filters,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) },
      );

      // Sort results into tag×day buckets.
      // Tag format: ['t', hashtag, '', accounts, uses]
      for (const event of allEvents) {
        for (const tag of sortedTags) {
          const tTag = event.tags.find(([name, value]) => name === 't' && value?.toLowerCase() === tag);
          if (!tTag) continue;
          // Find which day bucket this event belongs to
          const di = days.findIndex(({ since, until }) =>
            event.created_at >= since && event.created_at < until,
          );
          if (di === -1) continue;
          const uses = parseInt(tTag[4] || '0', 10);
          const bucket = sparkMap.get(tag)!;
          // Keep the highest uses value if multiple events land in the same bucket
          if (uses > bucket[di]) bucket[di] = uses;
        }
      }

      return sparkMap;
    },
    enabled: enabled && sortedTags.length > 0 && !!statsPubkey,
    staleTime: 5 * 60 * 1000,
  });
}
