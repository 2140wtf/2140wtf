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
