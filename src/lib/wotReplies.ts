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
 * The combined verdict used by reply surfaces: global NIP-85 rank OR the
 * viewer's own follow graph, whichever says yes.
 *
 * Fails open only when neither source has data. An empty rank map (the
 * assertions relays answered with nothing) does not count as data on its own;
 * a resolved local graph does, so spam still collapses during an NIP-85
 * outage.
 */
export function isTrustedBySources({
  pubkey,
  ranks,
  threshold,
  exempt,
  distance,
  localResolved,
}: {
  pubkey: string;
  ranks: ReadonlyMap<string, number> | undefined;
  threshold: number;
  exempt?: ReadonlySet<string>;
  /** Follow distance from the viewer in the local graph, when known. */
  distance?: number | null;
  /** True once the viewer's follow graph has loaded (and has follow edges). */
  localResolved: boolean;
}): WotTrustVerdict {
  if (threshold <= 0) return undefined;
  if (exempt?.has(pubkey)) return true;

  const rank = ranks?.get(pubkey);
  if (rank !== undefined && rank >= threshold) return true;
  if (localResolved && isWithinLocalWot(distance)) return true;

  const ranksResolved = ranks !== undefined && ranks.size > 0;
  if (!localResolved && !ranksResolved) return undefined;
  return false;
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

/**
 * Split reply roots into the trees to show and the roots to collapse.
 *
 * A node is kept when its author is trusted, or when any reply beneath it is.
 * That is what stops a collapsed spam reply from swallowing a real
 * conversation underneath it: the trusted answer keeps the whole branch open.
 *
 * `hiddenCount` counts every reply in the collapsed branches (not only the
 * roots), so the "Show N replies" row tells the truth.
 */
export function partitionTreeByTrust<T>(
  roots: readonly T[],
  getAuthor: (node: T) => string,
  getChildren: (node: T) => readonly T[],
  isTrusted: (pubkey: string) => WotTrustVerdict,
): { visible: T[]; hidden: T[]; hiddenCount: number } {
  interface Visited {
    keep: boolean;
    hidden: number;
  }

  const visit = (node: T): Visited => {
    const children = getChildren(node).map(visit);
    const trustedBelow = children.some((child) => child.keep);
    const keep = isTrusted(getAuthor(node)) !== false || trustedBelow;
    let hidden = children.reduce((total, child) => total + child.hidden, 0);
    if (!keep) hidden += 1;
    return { keep, hidden };
  };

  const visible: T[] = [];
  const hidden: T[] = [];
  let hiddenCount = 0;
  for (const root of roots) {
    const result = visit(root);
    hiddenCount += result.hidden;
    if (result.keep) {
      visible.push(root);
    } else {
      hidden.push(root);
    }
  }
  return { visible, hidden, hiddenCount };
}
