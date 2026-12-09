import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { anySignal, timeoutSignal } from '@/lib/abortSignal';
import {
  HOUSE_TRUST_PROVIDER,
  parseTrustProvider,
  TRUST_PROVIDER_LIST_KIND,
  type WotTrustProvider,
} from '@/lib/nip85';

/** Per-query timeout for the viewer's kind 10040 lookup. */
const PROVIDER_TIMEOUT_MS = 8_000;

/**
 * Resolve the NIP-85 rank provider the viewer adopted in their kind 10040.
 *
 * NIP-85 scores are personalized per observer, so the viewer's own provider
 * is the only correct source. The list may live on the viewer's relays or on
 * the scores relay where Brainstorm publishes it, so both are queried.
 *
 * Falls back to the house provider for guests, users without a provider, and
 * while the lookup is in flight.
 */
export function useWotProvider(enabled = true) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();

  const query = useQuery<WotTrustProvider | null>({
    queryKey: ['wot-provider', user?.pubkey ?? ''],
    enabled: enabled && !!user,
    queryFn: async ({ signal }) => {
      if (!user) return null;

      const timeout = anySignal([signal, timeoutSignal(PROVIDER_TIMEOUT_MS)]);
      const filters = [
        { kinds: [TRUST_PROVIDER_LIST_KIND], authors: [user.pubkey], limit: 5 },
      ];

      const results = await Promise.allSettled([
        nostr.query(filters, { signal: timeout }),
        nostr.group([HOUSE_TRUST_PROVIDER.relay]).query(filters, { signal: timeout }),
      ]);

      const events = results.flatMap((result) =>
        result.status === 'fulfilled' ? result.value : [],
      );
      const latest = events.sort((a, b) => b.created_at - a.created_at)[0];
      return parseTrustProvider(latest);
    },
    staleTime: 10 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: 1,
  });

  return {
    /** The viewer's provider, or the house provider as the fallback. */
    provider: query.data ?? HOUSE_TRUST_PROVIDER,
    /** True when the viewer adopted a provider of their own. */
    isCustom: !!query.data,
    isLoading: query.isLoading,
  };
}
