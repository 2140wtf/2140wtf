import type { NostrEvent } from '@nostrify/nostrify';

/** One node in the threaded reply tree rendered by `ThreadedReplyList`. */
export interface ReplyNode {
  event: NostrEvent;
  children: ReplyNode[];
  /** Sibling replies hidden from the inline thread chain. Revealed on demand. */
  hiddenChildren?: ReplyNode[];
}

/**
 * Defensive cap for reply tree construction. A crafted NIP-10/NIP-22 event
 * whose `e` tag points at itself (or a longer cycle) would otherwise recurse
 * until the tab crashes. Real threads never reach this depth.
 */
export const MAX_REPLY_TREE_DEPTH = 64;

/**
 * Build a threaded reply tree with two guards the renderer depends on:
 *
 * - a per-path `visited` set breaks cycles (A → B → A, or A → A);
 * - a depth cap bounds runaway nesting.
 *
 * A cycle is cut at the repeated node, which is kept as a leaf so the reply
 * still renders once instead of vanishing.
 */
export function buildReplyTree(
  roots: NostrEvent[],
  getChildren: (id: string) => NostrEvent[],
): ReplyNode[] {
  const path = new Set<string>();

  const buildNode = (event: NostrEvent, depth: number): ReplyNode => {
    if (depth >= MAX_REPLY_TREE_DEPTH || path.has(event.id)) {
      return { event, children: [] };
    }

    path.add(event.id);
    const allChildren = getChildren(event.id);

    let node: ReplyNode;
    if (allChildren.length <= 1) {
      node = {
        event,
        children: allChildren.map((child) => buildNode(child, depth + 1)),
      };
    } else {
      const [first, ...rest] = allChildren;
      node = {
        event,
        children: [buildNode(first, depth + 1)],
        hiddenChildren: rest.map((child) => buildNode(child, depth + 1)),
      };
    }

    path.delete(event.id);
    return node;
  };

  return roots.map((root) => buildNode(root, 0));
}

/** Result of pruning a reply tree by trust. */
export interface PrunedReplyTree {
  /** The tree with untrusted branches removed. */
  visible: ReplyNode[];
  /** Roots of every removed branch, for the “Show N replies” reveal. */
  hidden: ReplyNode[];
  /** Every reply removed (not only the roots). */
  hiddenCount: number;
}

/**
 * Remove untrusted branches at every depth.
 *
 * Deciding only at the roots is not enough: a trusted reply stays visible and
 * *everything under it* used to render, including spam comments replying to
 * that trusted answer. Here:
 *
 * - a trusted node is kept, and its children are pruned individually;
 * - an untrusted node is kept only when a trusted reply exists somewhere below
 *   it (so a real answer is never swallowed), and its other branches are
 *   pruned;
 * - an untrusted node with no trusted descendant is removed as a whole.
 *
 * `isTrusted` returning `undefined` fails open (keeps the node).
 */
export function pruneReplyTreeByTrust(
  roots: ReplyNode[],
  isTrusted: (pubkey: string) => boolean | undefined,
): PrunedReplyTree {
  interface Result {
    node: ReplyNode | null;
    hidden: ReplyNode[];
    hiddenCount: number;
    subtreeTrusted: boolean;
  }

  const countNodes = (node: ReplyNode): number => {
    let count = 1;
    for (const child of node.children) count += countNodes(child);
    for (const child of node.hiddenChildren ?? []) count += countNodes(child);
    return count;
  };

  const visit = (node: ReplyNode): Result => {
    const verdict = isTrusted(node.event.pubkey);
    const children = node.children.map(visit);
    const hiddenChildren = (node.hiddenChildren ?? []).map(visit);

    const trustedBelow =
      children.some((result) => result.subtreeTrusted) ||
      hiddenChildren.some((result) => result.subtreeTrusted);
    const keep = verdict !== false || trustedBelow;

    if (!keep) {
      return {
        node: null,
        hidden: [node],
        hiddenCount: countNodes(node),
        subtreeTrusted: false,
      };
    }

    const hidden = [
      ...children.flatMap((result) => result.hidden),
      ...hiddenChildren.flatMap((result) => result.hidden),
    ];

    return {
      node: {
        ...node,
        children: children.flatMap((result) => (result.node ? [result.node] : [])),
        ...(node.hiddenChildren
          ? {
              hiddenChildren: hiddenChildren.flatMap((result) =>
                result.node ? [result.node] : [],
              ),
            }
          : {}),
      },
      hidden,
      hiddenCount: hidden.reduce((sum, root) => sum + countNodes(root), 0),
      subtreeTrusted: verdict === true || trustedBelow,
    };
  };

  const results = roots.map(visit);
  return {
    visible: results.flatMap((result) => (result.node ? [result.node] : [])),
    hidden: results.flatMap((result) => result.hidden),
    hiddenCount: results.reduce((sum, result) => sum + result.hiddenCount, 0),
  };
}
