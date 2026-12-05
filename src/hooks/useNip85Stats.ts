import { useNostr } from '@nostrify/react';
import { useQuery, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { NostrEvent } from '@nostrify/nostrify';
import { useAppContext } from '@/hooks/useAppContext';

export interface Nip85EventStats {
  commentCount: number;
  repostCount: number;
  reactionCount: number;
  zapCount: number;
  zapAmount: number;
}

/** Whether a kind falls in an addressable range (NIP-33 kinds 30000-39999). */
export function isAddressableKind(kind: number): boolean {
  return kind >= 30000 && kind < 40000;
}

/** Compute the NIP-33 `a`-tag coordinate string for an addressable event. */
export function getNip85Addr(
  event: Pick<NostrEvent, 'kind' | 'pubkey' | 'tags'>,
): string | undefined {
  if (!isAddressableKind(event.kind)) return undefined;
  const dTag = event.tags.find(([n]) => n === 'd')?.[1] ?? '';
  return `${event.kind}:${event.pubkey}:${dTag}`;
}

/**
 * Canonical query key for NIP-85 event stats. Every reader and every
 * optimistic write must go through these helpers so they agree on the key.
 */
export function nip85EventStatsKey(
  eventId: string | undefined,
  statsPubkey: string | undefined,
): QueryKey {
  return ['nip85-event-stats', eventId, statsPubkey];
}

/** Canonical query key for NIP-85 addressable-event stats (kind 30384). */
export function nip85AddrStatsKey(
  addr: string | undefined,
  statsPubkey: string | undefined,
): QueryKey {
  return ['nip85-addr-stats', addr, statsPubkey];
}

/**
 * Key for the stats cache that backs a given event.
 *
 * Addressable events are keyed by their `a`-tag coordinate (kind 30384),
 * everything else by event id (kind 30383). Pass the full event when it is
 * available; otherwise the event-id variant is used.
 */
export function nip85StatsKey(
  eventId: string | undefined,
  statsPubkey: string | undefined,
  event?: Pick<NostrEvent, 'kind' | 'pubkey' | 'tags'>,
): QueryKey {
  const addr = event ? getNip85Addr(event) : undefined;
  return addr ? nip85AddrStatsKey(addr, statsPubkey) : nip85EventStatsKey(eventId, statsPubkey);
}

/** Counters that optimistic interactions are allowed to bump. */
export type Nip85Counter = 'commentCount' | 'repostCount' | 'reactionCount';

export interface Nip85StatsSnapshot {
  key: QueryKey;
  previous: Nip85EventStats | null | undefined;
}

/**
 * Optimistically bump one NIP-85 counter for the given key.
 *
 * A snapshot is returned so callers can restore it if publishing fails. If the
 * stats query has not produced a value yet (`undefined`) or returned no stats
 * (`null`), nothing is written — we never fabricate a count from nothing.
 */
export function bumpNip85Counter(
  queryClient: QueryClient,
  key: QueryKey,
  counter: Nip85Counter,
  delta: number,
): Nip85StatsSnapshot {
  const previous = queryClient.getQueryData<Nip85EventStats | null>(key);
  if (previous) {
    queryClient.setQueryData<Nip85EventStats | null>(key, {
      ...previous,
      [counter]: Math.max(0, (previous[counter] ?? 0) + delta),
    });
  }
  return { key, previous };
}

/** Restore a snapshot taken by bumpNip85Counter. */
export function restoreNip85Counter(
  queryClient: QueryClient,
  snapshot: Nip85StatsSnapshot,
): void {
  if (snapshot.previous !== undefined) {
    queryClient.setQueryData<Nip85EventStats | null>(snapshot.key, snapshot.previous);
  }
}

export interface Nip85UserStats {
  followers: number;
  postCount: number;
}

/**
 * Fetches NIP-85 event stats (kind 30383) from the configured stats pubkey.
 * Returns undefined if no stats are available.
 *
 * Stats lookups are batched automatically: 20 NoteCards mounting in the same
 * frame produce a single REQ with `#d: [id1, ..., id20]` instead of 20
 * separate REQs, thanks to the AppPool's request batching.
 */
export function useNip85EventStats(eventId: string | undefined) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const statsPubkey = config.nip85StatsPubkey;

  return useQuery<Nip85EventStats | null>({
    queryKey: nip85EventStatsKey(eventId, statsPubkey),
    queryFn: async ({ signal }) => {
      if (!eventId || !statsPubkey) return null;

      try {
        const events = await nostr.query(
          [{ kinds: [30383], authors: [statsPubkey], '#d': [eventId], limit: 1 }],
          { signal },
        );

        if (events.length === 0) return null;

        const event = events[0];
        const getTagValue = (tagName: string): number => {
          const tag = event.tags.find(([name]) => name === tagName);
          return tag?.[1] ? parseInt(tag[1], 10) : 0;
        };

        return {
          commentCount: getTagValue('comment_cnt'),
          repostCount: getTagValue('repost_cnt'),
          reactionCount: getTagValue('reaction_cnt'),
          zapCount: getTagValue('zap_cnt'),
          zapAmount: getTagValue('zap_amount'),
        };
      } catch {
        return null;
      }
    },
    enabled: !!eventId && !!statsPubkey,
    staleTime: 30 * 1000,
    retry: false,
  });
}

/**
 * Fetches NIP-85 user stats (kind 30382) from the configured stats pubkey.
 * Returns undefined if no stats are available.
 */
export function useNip85UserStats(pubkey: string | undefined) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const statsPubkey = config.nip85StatsPubkey;

  return useQuery<Nip85UserStats | null>({
    queryKey: ['nip85-user-stats', pubkey, statsPubkey],
    queryFn: async ({ signal }) => {
      if (!pubkey || !statsPubkey) return null;

      const timeout = AbortSignal.timeout(2000);
      const combined = AbortSignal.any([signal, timeout]);

      try {
        const events = await nostr.query(
          [
            {
              kinds: [30382],
              authors: [statsPubkey],
              '#d': [pubkey],
              limit: 1,
            },
          ],
          { signal: combined },
        );

        if (events.length === 0) return null;

        const event = events[0];
        const getTagValue = (tagName: string): number => {
          const tag = event.tags.find(([name]) => name === tagName);
          return tag?.[1] ? parseInt(tag[1], 10) : 0;
        };

        return {
          followers: getTagValue('followers'),
          postCount: getTagValue('post_cnt'),
        };
      } catch {
        return null;
      }
    },
    enabled: !!pubkey && !!statsPubkey,
    staleTime: 60 * 1000,
    retry: false,
  });
}

/**
 * Fetches NIP-85 addressable event stats (kind 30384) from the configured stats pubkey.
 * Returns undefined if no stats are available.
 */
export function useNip85AddrStats(addr: string | undefined) {
  const { nostr } = useNostr();
  const { config } = useAppContext();
  const statsPubkey = config.nip85StatsPubkey;

  return useQuery<Nip85EventStats | null>({
    queryKey: nip85AddrStatsKey(addr, statsPubkey),
    queryFn: async ({ signal }) => {
      if (!addr || !statsPubkey) return null;

      const timeout = AbortSignal.timeout(2000);
      const combined = AbortSignal.any([signal, timeout]);

      try {
        const events = await nostr.query(
          [
            {
              kinds: [30384],
              authors: [statsPubkey],
              '#d': [addr],
              limit: 1,
            },
          ],
          { signal: combined },
        );

        if (events.length === 0) return null;

        const event = events[0];
        const getTagValue = (tagName: string): number => {
          const tag = event.tags.find(([name]) => name === tagName);
          return tag?.[1] ? parseInt(tag[1], 10) : 0;
        };

        return {
          commentCount: getTagValue('comment_cnt'),
          repostCount: getTagValue('repost_cnt'),
          reactionCount: getTagValue('reaction_cnt'),
          zapCount: getTagValue('zap_cnt'),
          zapAmount: getTagValue('zap_amount'),
        };
      } catch {
        return null;
      }
    },
    enabled: !!addr && !!statsPubkey,
    staleTime: 30 * 1000,
    retry: false,
  });
}
