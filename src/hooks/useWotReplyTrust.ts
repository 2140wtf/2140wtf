import { useCallback, useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFollows } from '@/hooks/useFollows';
import { useWotFilterSetting } from '@/hooks/useWotFilterSetting';
import { useWotRanks } from '@/hooks/useWotRanks';
import { isTrustedByRank, type WotTrustVerdict } from '@/lib/wotReplies';

interface WotReplyTrustOptions {
  /** Pubkeys that always pass, on top of the viewer and their follows (e.g. the thread root's author). */
  exempt?: readonly string[];
}

/**
 * Trust verdicts for reply authors, reusing the account's Web-of-Trust content
 * filter (the same switch and threshold as the feed).
 *
 * Returns `isTrusted(pubkey)` where `false` means "collapse this reply" and
 * `undefined` means "cannot decide yet" — callers fail open. The viewer, the
 * people they follow, and `options.exempt` always pass.
 *
 * Ranks are fetched once per distinct author set and cached by react-query,
 * so opening many threads reuses the same assertions.
 */
export function useWotReplyTrust(
  authors: readonly string[],
  options?: WotReplyTrustOptions,
) {
  const { user } = useCurrentUser();
  const wot = useWotFilterSetting();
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
  // no rank query. That also keeps the 500-author query cap for the rest.
  const scoredCandidates = useMemo(
    () => candidates.filter((pubkey) => !exempt.has(pubkey)),
    [candidates, exempt],
  );
  const { ranks, isLoading, isError, refetch } = useWotRanks(scoredCandidates, active);

  const isTrusted = useCallback(
    (pubkey: string): WotTrustVerdict =>
      active ? isTrustedByRank(pubkey, ranks, wot.threshold, exempt) : undefined,
    [active, exempt, ranks, wot.threshold],
  );

  return {
    isTrusted,
    /** True when the filter applies at all (signed in, enabled, threshold > 0). */
    active,
    /** True once rank assertions have loaded (and the filter can decide). */
    resolved: ranks !== undefined,
    threshold: wot.threshold,
    isLoading,
    isError,
    refetch,
  };
}
