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
  WOT_MAX_AUTHORS,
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

  // Derive the deduplicated, capped author list from a stable key so the
  // memo doesn't rerun when callers pass a fresh array literal each render.
  const candidatesKey = candidates.join(',');
  const authors = useMemo(
    () => (candidatesKey ? [...new Set(candidatesKey.split(','))].slice(0, WOT_MAX_AUTHORS) : []),
    [candidatesKey],
  );
  const authorsKey = authors.join(',');

  const { provider } = useWotProvider(enabled);
  const relays =
    provider.pubkey === HOUSE_TRUST_PROVIDER.pubkey
      ? [...HOUSE_TRUST_RELAYS]
      : [provider.relay];

  const query = useQuery<Map<string, number>>({
    queryKey: ['nip85-ranks', provider.pubkey, provider.relay, authorsKey],
    queryFn: async ({ signal }) => {
      const chunks = chunkPubkeys(authors);
      const byId = new Map<string, NostrEvent>();
      let failedChunks = 0;

      for (const chunk of chunks) {
        let received = 0;
        let ok = false;

        try {
          const events = await fetchProviderRanks(nostr, provider, relays, chunk, signal);
          ok = true;
          received = events.length;
          for (const event of events) byId.set(event.id, event);
        } catch {
          // A dead provider relay must not blank the filter; try the house.
        }

        // The viewer's provider may not have scored these authors yet (or its
        // relay may be down). The house perspective is a safe fallback.
        if ((!ok || received === 0) && provider.pubkey !== HOUSE_TRUST_PROVIDER.pubkey) {
          try {
            const house = await fetchProviderRanks(
              nostr,
              HOUSE_TRUST_PROVIDER,
              HOUSE_TRUST_RELAYS,
              chunk,
              signal,
            );
            ok = true;
            for (const event of house) byId.set(event.id, event);
          } catch {
            // Both sources failed for this chunk.
          }
        }

        if (!ok) failedChunks += 1;
      }

      if (failedChunks === chunks.length) {
        throw new Error('WoT rank provider unreachable on all selected relays');
      }
      return parseRankAssertions([...byId.values()]);
    },
    enabled: enabled && authors.length > 0,
    staleTime: 6 * 60 * 60 * 1000, // 6 hours — provider ranks drift slowly
    gcTime: 24 * 60 * 60 * 1000, // 24 hours
    retry: 1,
  });

  return {
    ranks: query.data,
    /** True while the first rank fetch is in flight (callers show unfiltered). */
    isLoading: enabled && authors.length > 0 && query.data === undefined && query.isPending,
    /** True when every provider relay failed (callers can offer a retry). */
    isError: enabled && authors.length > 0 && query.isError,
    /** Re-run the rank fetch after a relay failure. */
    refetch: query.refetch,
    /** How many of the candidate authors have any rank assertion. */
    scoredCount: query.data?.size ?? 0,
    totalCount: authors.length,
    /** Which provider answered: the viewer's own or the house fallback. */
    provider,
  };
}
