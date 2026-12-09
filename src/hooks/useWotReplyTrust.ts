import { useCallback, useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useWot } from '@/hooks/useWot';
import { useWotFilterSetting, type WotFilterSettings } from '@/hooks/useWotFilterSetting';
import { useWotRanks } from '@/hooks/useWotRanks';
import { isTrustedBySources, type WotTrustVerdict } from '@/lib/wotReplies';

interface WotReplyTrustOptions {
  /** Pubkeys that always pass, on top of the viewer and their follows (e.g. the thread root's author). */
  exempt?: readonly string[];
  /** Share one settings instance with the caller so a toggle updates this hook. */
  settings?: WotFilterSettings;
}

/**
 * Trust verdicts for reply authors, reusing the account's Web-of-Trust content
 * filter (the same switch and threshold as the feed).
 *
 * An author passes when they are inside the viewer's two-hop follow graph.
 * Global NIP-85 rank is only the fallback when the local graph is unavailable
 * (no follows, or the graph fetch failed) — a bought-follower spam account can
 * score high globally while being nowhere in the viewer's graph.
 *
 * Returns `isTrusted(pubkey)` where `false` means "collapse this reply" and
 * `undefined` means "no source can decide" — callers fail open. The viewer,
 * the people they follow, and `options.exempt` always pass.
 */
export function useWotReplyTrust(
  authors: readonly string[],
  options?: WotReplyTrustOptions,
) {
  const { user } = useCurrentUser();
  const ownWot = useWotFilterSetting();
  const wot = options?.settings ?? ownWot;
  const { data: follows } = useFollows();

  const candidates = useMemo(() => [...new Set(authors)], [authors]);
  const active = !!user && wot.enabled && wot.replies && wot.threshold > 0;

  const exempt = useMemo(() => {
    const set = new Set<string>(options?.exempt ?? []);
    if (user) set.add(user.pubkey);
    for (const pubkey of follows ?? []) set.add(pubkey);
    return set;
  }, [follows, options?.exempt, user]);

  // Exempt authors (self, follows, the thread root) always pass, so they need
  // no rank query.
  const scoredCandidates = useMemo(
    () => candidates.filter((pubkey) => !exempt.has(pubkey)),
    [candidates, exempt],
  );
  // Local graph first: it decides replies whenever it is available, and the
  // rank query is skipped entirely then. That keeps personalized reading
  // patterns off third-party assertion relays and saves the fetches.
  const localGraph = useWot(scoredCandidates, { enabled: active });
  const localResolved =
    active && (follows?.length ?? 0) > 0 && localGraph.data !== undefined;
  const localComplete = localResolved && localGraph.complete;

  // Only ask a provider for ranks when the local graph cannot answer (no
  // follows yet, or its fetch failed). Wait for the graph's first load so a
  // normal session never leaks the reply authors.
  const rankFallback = active && !localGraph.isLoading && !localResolved;
  const { ranks, isLoading, isError, refetch } = useWotRanks(scoredCandidates, rankFallback);

  const ranksResolved = ranks !== undefined && ranks.size > 0;

  const isTrusted = useCallback(
    (pubkey: string): WotTrustVerdict =>
      active
        ? isTrustedBySources({
            pubkey,
            ranks,
            threshold: wot.threshold,
            exempt,
            distance: localGraph.scores.get(pubkey)?.distance,
            localResolved,
            localComplete,
          })
        : undefined,
    [active, exempt, localComplete, localGraph.scores, localResolved, ranks, wot.threshold],
  );

  return {
    isTrusted,
    /** True when the filter applies at all (signed in, enabled, threshold > 0). */
    active,
    /** True once at least one trust source can answer. */
    resolved: localResolved || ranksResolved,
    threshold: wot.threshold,
    isLoading,
    isError,
    refetch,
  };
}
