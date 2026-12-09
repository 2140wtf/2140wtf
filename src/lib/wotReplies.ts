// ============================================================================
// Web-of-Trust decisions for reply surfaces (threads, comments, notifications).
//
// The feed filter (`src/lib/wotFilter.ts` + `useWotRanks`) removes posts from
// feeds. Replies need a softer rule: a reply outside the web of trust is
// *collapsed*, never removed, and it is kept open when someone trusted has
// answered it — otherwise a spam reply would take a real conversation down
// with it.
//
// A verdict is three-valued on purpose:
//   * `true`      — the author is inside the web of trust;
//   * `false`     — the author is outside it (collapse);
//   * `undefined` — the filter cannot decide (no source is loaded, no user,
//                   or the filter is off). Every caller fails open on this.
//
// Trust comes from two independent sources, so one relay outage cannot switch
// the filter off: global NIP-85 ranks (`isTrustedByRank`) and the viewer's own
// follow graph (`isWithinLocalWot`). Follows, the viewer and caller-supplied
// exemptions always pass.
//
// Everything here is pure and synchronous — no relay access, no React.
// ============================================================================

/** `true` inside, `false` outside, `undefined` when the filter cannot decide. */
export type WotTrustVerdict = boolean | undefined;

/**
 * Rank of an author below which their replies are collapsed. Follows, the
 * viewer and caller-supplied exemptions always pass.
 *
 * `ranks` is the NIP-85 map from `useWotRanks`; a missing entry counts as
 * rank 0 ("unknown"), matching the feed filter.
 */
export function isTrustedByRank(
  pubkey: string,
  ranks: ReadonlyMap<string, number> | undefined,
  threshold: number,
  exempt?: ReadonlySet<string>,
): WotTrustVerdict {
  // Ranks still loading (or the relay failed): show everything.
  if (!ranks) return undefined;
  // A threshold of 0 turns the filter off.
  if (threshold <= 0) return undefined;
  if (exempt?.has(pubkey)) return true;
  return (ranks.get(pubkey) ?? 0) >= threshold;
}

/** A follow distance within this many hops counts as inside the local graph. */
export const LOCAL_WOT_DEPTH = 2;

/**
 * Whether a follow-graph distance is inside the local Web of Trust.
 *
 * `null`/`undefined` means the candidate is unreachable (or the graph is not
 * loaded) and is not trusted by this source. Callers must check that the graph
 * itself is resolved before reading `false` as "outside".
 */
export function isWithinLocalWot(
  distance: number | null | undefined,
  maxDistance: number = LOCAL_WOT_DEPTH,
): boolean {
  return distance !== null && distance !== undefined && distance <= maxDistance;
}

/**
 * The combined verdict used by reply surfaces.
 *
 * Replies answer "do I know this person?", so the viewer's **own follow
 * graph wins whenever it is loaded**: inside two hops is trusted, outside is
 * not — even if a global rank is high. A spam account with 136 bought
 * followers can score 88 on a global provider while being nowhere in the
 * viewer's graph; global rank must not override that.
 *
 * Global NIP-85 rank is only the fallback when the local graph is unavailable
 * (no follows yet, or the graph fetch failed). Fails open only when neither
 * source has data.
 */
export function isTrustedBySources({
  pubkey,
  ranks,
  threshold,
  exempt,
  distance,
  localResolved,
  localComplete,
}: {
  pubkey: string;
  ranks: ReadonlyMap<string, number> | undefined;
  threshold: number;
  exempt?: ReadonlySet<string>;
  /** Follow distance from the viewer in the local graph, when known. */
  distance?: number | null;
  /** True once the viewer's follow graph has loaded (and has follow edges). */
  localResolved: boolean;
  /**
   * True only when the graph is complete (every depth-2 batch loaded, no cap).
   * On a partial graph an unreachable author is "unknown", not "outside".
   */
  localComplete: boolean;
}): WotTrustVerdict {
  if (threshold <= 0) return undefined;
  if (exempt?.has(pubkey)) return true;

  // The viewer's graph decides when it is available. If the graph is only
  // partial, an unreachable author fails open instead of being collapsed.
  if (localResolved) {
    if (isWithinLocalWot(distance)) return true;
    return localComplete ? false : undefined;
  }

  // No local graph: fall back to the global provider's rank.
  if (ranks !== undefined && ranks.size > 0) {
    return (ranks.get(pubkey) ?? 0) >= threshold;
  }
  return undefined;
}

/** Split a flat list of items by their author's trust verdict. */
export function partitionFlatByTrust<T>(
  items: readonly T[],
  getAuthor: (item: T) => string,
  isTrusted: (pubkey: string) => WotTrustVerdict,
): { visible: T[]; hidden: T[] } {
  const visible: T[] = [];
  const hidden: T[] = [];
  for (const item of items) {
    if (isTrusted(getAuthor(item)) === false) {
      hidden.push(item);
    } else {
      visible.push(item);
    }
  }
  return { visible, hidden };
}
