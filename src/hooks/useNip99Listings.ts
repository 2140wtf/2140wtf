import { type NostrEvent, type NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { NIP99_RELAYS } from '@/lib/appRelays';
import { dedupeNip99Listings, isArtListing, NIP99_CLASSIFIED_KIND } from '@/lib/nip99';
import { queryWithReachability } from '@/lib/relayQuery';

const QUERY_LIMIT = 500;
const LOOKBACK_DAYS = 180;
/**
 * Relay queries resolve when relays EOSE or the timeout fires — so the
 * timeout IS the perceived load time. Keep it tight: the fastest relays
 * answer well under a second, and anything slower is not worth waiting for
 * on first paint. Default and extra relay sets run in parallel.
 */
const DEFAULT_TIMEOUT_MS = 3_000;
const EXTRA_TIMEOUT_MS = 3_500;

export type Nip99Category = 'art' | 'all' | string;

export interface UseNip99ListingsOptions {
  category?: Nip99Category;
  search?: string;
  onlyActive?: boolean;
  /** How far back to look, in days. Default 180. */
  lookbackDays?: number;
  /** Maximum events to fetch per relay set. Default 500. */
  limit?: number;
}

function normalizeSearch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function normalizeUrl(url: string): string {
  return url.toLowerCase().replace(/\/+$/, '');
}

function categoryTag(category: string): string | undefined {
  // 'all' and 'art' are matched locally: 'art' uses a broad text/tag matcher
  // so we don't miss listings tagged "bitcoinart", "digitalart", etc.
  if (category === 'all' || category === 'art') {
    return undefined;
  }
  return category.toLowerCase();
}

export function useNip99Listings(options: UseNip99ListingsOptions = {}) {
  const { category = 'all', search = '', onlyActive = true } = options;
  const lookbackDays = options.lookbackDays ?? LOOKBACK_DAYS;
  const limit = options.limit ?? QUERY_LIMIT;
  const { nostr } = useNostr();
  const { config } = useAppContext();

  const readRelays = config.relayMetadata.relays
    .filter((r) => r.read)
    .map((r) => r.url);
  const normalizedRead = new Set(readRelays.map(normalizeUrl));
  const extraRelays = NIP99_RELAYS.filter(
    (url) => !normalizedRead.has(normalizeUrl(url)),
  );

  const queryKey = useMemo(
    () => ['nip99-listings', 'feed', category.toLowerCase(), lookbackDays, limit],
    [category, lookbackDays, limit],
  );

  interface ListingsQueryResult {
    events: NostrEvent[];
    /** False when the read hit its deadline without any relay answering. */
    relayReachable: boolean;
  }

  const { data, isLoading, isSuccess, error, refetch } = useQuery<ListingsQueryResult>({
    queryKey,
    queryFn: async ({ signal }) => {
      const since = Math.floor(Date.now() / 1000) - 86400 * lookbackDays;
      const relayFilter: NostrFilter = {
        kinds: [NIP99_CLASSIFIED_KIND],
        limit,
        since,
      };
      const tag = categoryTag(category);
      if (tag) {
        relayFilter['#t'] = [tag];
      }

      // Run both relay sets in parallel — the extra-relay query used to run
      // strictly after the default one, which doubled the time to first card.
      // The reachability wrapper keeps the distinction between "answered but
      // empty" and "nothing answered before the deadline" that NPool.query
      // otherwise erases.
      const defaultRead = queryWithReachability(
        (readSignal) => nostr.query([relayFilter], { signal: readSignal }),
        signal,
        DEFAULT_TIMEOUT_MS,
      );

      const extraRead =
        extraRelays.length > 0
          ? queryWithReachability(
              (readSignal) => nostr.group(extraRelays).query([relayFilter], { signal: readSignal }),
              signal,
              EXTRA_TIMEOUT_MS,
            ).catch(() => ({ data: [] as NostrEvent[], relayReachable: false })) // best-effort: extra relays are not required
          : Promise.resolve({ data: [] as NostrEvent[], relayReachable: false });

      const [defaultResult, extraResult] = await Promise.all([defaultRead, extraRead]);

      const all = new Map<string, NostrEvent>();
      for (const ev of defaultResult.data) all.set(ev.id, ev);
      for (const ev of extraResult.data) all.set(ev.id, ev);
      return {
        events: Array.from(all.values()).sort((a, b) => b.created_at - a.created_at),
        relayReachable: defaultResult.relayReachable || extraResult.relayReachable,
      };
    },
    staleTime: 10 * 60 * 1000, // 10 minutes — revisits render instantly from cache
    gcTime: 30 * 60 * 1000,
  });

  const rawEvents = useMemo(() => data?.events ?? [], [data]);

  const listings = useMemo(() => {
    let items = dedupeNip99Listings(rawEvents);

    if (category === 'art') {
      items = items.filter(isArtListing);
    } else if (category && category !== 'all') {
      const tag = category.toLowerCase();
      items = items.filter((l) => l.categories.includes(tag));
    }

    if (onlyActive) {
      items = items.filter((l) => l.status === 'active');
    }

    const q = normalizeSearch(search);
    if (q) {
      items = items.filter((l) => {
        const hay = normalizeSearch(`${l.title} ${l.summary} ${l.content} ${l.categories.join(' ')} ${l.location ?? ''}`);
        return hay.includes(q);
      });
    }

    return items;
  }, [rawEvents, category, onlyActive, search]);

  return {
    listings,
    isLoading,
    error: error ? (error instanceof Error ? error.message : 'Failed to load marketplace listings') : null,
    /**
     * True when the query settled with zero raw events and no relay answered
     * before the deadline. The UI must render this as a connection problem,
     * not as an empty shop.
     */
    relayUnreachable: isSuccess && rawEvents.length === 0 && !(data?.relayReachable ?? true),
    refetch,
  };
}
