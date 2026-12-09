import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import type { NostrEvent, NPool } from '@nostrify/nostrify';
import { useMemo } from 'react';

import { useWotProvider } from '@/hooks/useWotProvider';
import {
  chunkPubkeys,
  HOUSE_TRUST_PROVIDER,
  HOUSE_TRUST_RELAYS,
  NIP85_KIND,
  parseRankAssertions,
  type WotTrustProvider,
} from '@/lib/nip85';

/** Per-query relay timeout. */
const RANKS_TIMEOUT = 12_000;

/** Combine react-query's cancellation signal with a hard per-query timeout. */
function ranksSignal(signal: AbortSignal): AbortSignal {
  // AbortSignal.any is missing on older Safari — degrade to the timeout only.
  return typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, AbortSignal.timeout(RANKS_TIMEOUT)])
    : AbortSignal.timeout(RANKS_TIMEOUT);
}

/** How long a fetched rank card stays usable without re-asking a relay. */
const RANK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RANK_CACHE_MAX = 5_000;

/**
 * Per-session cache of fetched ranks, keyed by provider + subject.
 *
 * Feed pages overlap heavily; without this, every page re-sent the same
 * author pubkeys to the assertion relay. Only positive ranks are cached (a
 * missing card still needs a fresh look), so `scoredCount` stays honest.
 */
const rankCache = new Map<string, { rank: number; at: number }>();

function rankCacheKey(provider: WotTrustProvider, pubkey: string): string {
  return `${provider.pubkey}:${pubkey}`;
}

function readCachedRank(
  provider: WotTrustProvider,
  pubkey: string,
  now: number,
): number | undefined {
  const key = rankCacheKey(provider, pubkey);
  const entry = rankCache.get(key);
  if (!entry) return undefined;
  if (now - entry.at > RANK_CACHE_TTL_MS) {
    rankCache.delete(key);
    return undefined;
  }
  return entry.rank;
}

function writeCachedRank(
  provider: WotTrustProvider,
  pubkey: string,
  rank: number,
  now: number,
): void {
  rankCache.set(rankCacheKey(provider, pubkey), { rank, at: now });
  // Map preserves insertion order; drop the oldest beyond the cap.
  while (rankCache.size > RANK_CACHE_MAX) {
    const oldest = rankCache.keys().next().value;
    if (!oldest) break;
    rankCache.delete(oldest);
  }
}

/** Fetch one chunk of rank cards from a provider, across the provider's relays. */
async function fetchProviderRanks(
  nostr: NPool,
  provider: WotTrustProvider,
  relays: readonly string[],
  chunk: string[],
  signal: AbortSignal,
): Promise<NostrEvent[]> {
  return nostr.group([...relays]).query(
    [{ kinds: [NIP85_KIND], authors: [provider.pubkey], '#d': chunk }],
    { signal: ranksSignal(signal) },
  );
}

/**
 * Web-of-Trust ranks (0..100) for a set of candidate pubkeys, from the
 * viewer's own NIP-85 provider.
 *
 * Batched into `#d` filters and cached for 6 hours. A missing entry means the
 * provider has not scored that pubkey — callers treat it as rank 0.
 *
 * Personalized scores must come from ONE provider. The old implementation
 * queried every provider on the relay and took the median, blending unrelated
 * observers into a rank nobody assigned; a group of providers could also move
 * it. See `useWotProvider` for the viewer/house selection.
 *
 * While ranks load (or when disabled), `ranks` is undefined and callers show
 * the unfiltered list.
 */
export function useWotRanks(candidates: string[], enabled: boolean) {
  const { nostr } = useNostr();

  // Derive the deduplicated author list from a stable key so the memo doesn't
  // rerun when callers pass a fresh array literal each render. No cap: the
  // chunks bound each filter, and silently dropping authors would turn them
  // into rank 0 and hide them.
  const candidatesKey = candidates.join(',');
  const authors = useMemo(
    () => (candidatesKey ? [...new Set(candidatesKey.split(','))] : []),
    [candidatesKey],
  );
  const authorsKey = authors.join(',');

  const { provider, isLoading: providerLoading } = useWotProvider(enabled);
  const relays =
    provider.pubkey === HOUSE_TRUST_PROVIDER.pubkey
      ? [...HOUSE_TRUST_RELAYS]
      : [provider.relay];

  const query = useQuery<Map<string, number>>({
    queryKey: ['nip85-ranks', provider.pubkey, provider.relay, authorsKey],
    queryFn: async ({ signal }) => {
      const now = Date.now();
      const cached = new Map<string, number>();
      const missing: string[] = [];

      // Only ask the relay for authors this session has not scored yet.
      for (const author of authors) {
        const rank = readCachedRank(provider, author, now);
        if (rank !== undefined) cached.set(author, rank);
        else missing.push(author);
      }
      if (missing.length === 0) return cached;

      const chunks = chunkPubkeys(missing);
      const byId = new Map<string, NostrEvent>();
      let failedChunks = 0;

      for (const chunk of chunks) {
        try {
          const events = await fetchProviderRanks(nostr, provider, relays, chunk, signal);
          for (const event of events) byId.set(event.id, event);
        } catch {
          failedChunks += 1;
        }
      }

      if (failedChunks === chunks.length) {
        // A partial cache is still useful; only fail when nothing is known.
        if (cached.size > 0) return cached;
        throw new Error('WoT rank provider unreachable on all selected relays');
      }

      // Verify the provider's signature author and keep only its newest card
      // per subject. House cards must never be merged into a custom provider's
      // result: that would blend two perspectives.
      const fresh = parseRankAssertions([...byId.values()], provider.pubkey);
      const result = new Map(cached);
      for (const [pubkey, rank] of fresh) {
        result.set(pubkey, rank);
        writeCachedRank(provider, pubkey, rank, now);
      }
      return result;
    },
    enabled: enabled && authors.length > 0 && !providerLoading,
    // Appending a page changes `authorsKey`; keep the previous page's ranks
    // for the same provider so the feed does not flash unfiltered mid-scroll.
    placeholderData: (previousData, previousQuery) => {
      const key = previousQuery?.queryKey;
      if (
        !Array.isArray(key) ||
        key[1] !== provider.pubkey ||
        key[2] !== provider.relay
      ) {
        return undefined;
      }
      return previousData as Map<string, number> | undefined;
    },
    staleTime: 6 * 60 * 60 * 1000, // 6 hours — provider ranks drift slowly
    gcTime: 24 * 60 * 60 * 1000, // 24 hours
    retry: 1,
  });

  return {
    ranks: query.data,
    /** True while the first rank fetch is in flight (callers show unfiltered). */
    isLoading:
      enabled &&
      authors.length > 0 &&
      (providerLoading || (query.data === undefined && query.isPending)),
    /** True when every provider relay failed (callers can offer a retry). */
    isError: enabled && authors.length > 0 && query.isError,
    /** Re-run the rank fetch after a relay failure. */
    refetch: query.refetch,
    /** How many of the candidate authors have any rank assertion. */
    scoredCount: query.data?.size ?? 0,
    totalCount: authors.length,
    /** Which provider answered: the viewer's own or the house provider. */
    provider,
  };
}
