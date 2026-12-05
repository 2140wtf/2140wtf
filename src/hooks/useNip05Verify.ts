import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { useNip05Resolve } from '@/hooks/useNip05Resolve';

/**
 * Verifies a NIP-05 identifier against an expected pubkey.
 *
 * VERIFICATION means the identifier's owning domain says so: the primary path
 * delegates to useNip05Resolve and the result is `true` only when the domain's
 * .well-known/nostr.json maps the identifier to exactly `pubkey`.
 *
 * KIND-0 CLAIM (never verification): a pubkey's own kind-0 metadata can
 * declare any `nip05` string without owning that domain, so it is a
 * self-assertion. When the HTTP check fails — CORS block, HTTP 4xx, network
 * error (including a fresh negative-cache hit inside useNip05Resolve) — or
 * definitively reports the identifier absent, we still query the expected
 * pubkey's kind-0 event and expose `claimedInKind0`. That claim is:
 *   - never used for `data` (the verified flag the badges render on),
 *   - never written into the shared NIP-05 resolution cache (a self-claim
 *     must not become a future "resolution"),
 *   - available to any UI that explicitly wants to show "claimed".
 *
 * Returns `data: true` only on an HTTP match. `isPending`/`isError` describe
 * the HTTP query, so callers can distinguish "still checking" from "domain
 * unreachable".
 */
export function useNip05Verify(nip05: string | undefined, pubkey: string | undefined) {
  const { nostr } = useNostr();
  const resolveQuery = useNip05Resolve(nip05);

  // The HTTP verification "failed" when it errored (CORS/4xx/network —
  // including the negative-cache fast-fail) or returned a definitive null
  // (identifier absent from the well-known document). While the resolve
  // query is merely pending there is nothing to fall back from yet.
  const httpFailed = !!nip05 && !!pubkey && (resolveQuery.isError || resolveQuery.data === null);

  const claimQuery = useQuery<boolean>({
    queryKey: ['nip05-kind0-claim', nip05, pubkey],
    queryFn: async ({ signal }) => {
      // One kind-0 query for the pubkey we already have (mirrors the pool
      // usage in useAuthor.ts / authorQueryOptions).
      const [event] = await nostr.query(
        [{ kinds: [0], authors: [pubkey!], limit: 1 }],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) },
      );
      if (!event) return false;
      try {
        const content = JSON.parse(event.content) as { nip05?: unknown };
        // NIP-05 identifiers are case-insensitive per spec; compare modulo
        // case so a profile claiming "Chad@host" matches the URL's
        // "chad@host" — mirroring the case-insensitive name lookup in
        // useNip05Resolve.
        return typeof content.nip05 === 'string'
          && content.nip05.toLowerCase() === nip05!.toLowerCase();
      } catch {
        return false; // malformed kind-0 content — no claim to read
      }
    },
    enabled: httpFailed,
    staleTime: 60 * 60 * 1000,  // 1 hour — same freshness window as resolve
    gcTime: 2 * 60 * 60 * 1000,
    retry: 1, // relay queries can transiently fail (EOSE races, flaky relays)
  });

  const { data: resolvedPubkey, ...rest } = resolveQuery;

  // Verified = the DOMAIN resolved the identifier to this pubkey. A matching
  // kind-0 claim is deliberately excluded: it proves nothing about ownership.
  const verifiedByHttp = resolvedPubkey != null && !!pubkey && resolvedPubkey === pubkey;
  const claimedInKind0 = claimQuery.data === true;

  return {
    ...rest,
    /** True only when the well-known document maps the identifier to `pubkey`. */
    data: verifiedByHttp,
    verifiedByHttp,
    /** True when the pubkey's own kind-0 metadata claims this identifier. */
    claimedInKind0,
  };
}
