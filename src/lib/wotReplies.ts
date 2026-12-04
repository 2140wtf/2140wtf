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
//   * `undefined` — the filter cannot decide yet (ranks not loaded, no user,
//                   or the filter is off). Every caller fails open on this.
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
