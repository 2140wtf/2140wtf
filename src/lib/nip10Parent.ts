import type { NostrEvent } from '@nostrify/nostrify';

/**
 * The parent an event replies to, following the NIP-10 conventions:
 *
 * - a `reply`-marked `e` tag is the parent;
 * - otherwise the **last** `e` tag is the parent (NIP-10 clients put the root
 *   first and the direct parent last);
 * - NIP-22 comments (kind 1111) carry a single `e` tag: the parent.
 *
 * The old code took the **first** `e` tag, which is usually the thread root,
 * so nested kind-1 replies under a non-kind-1 root were misclassified as
 * top-level comments.
 */
export function parentEventId(event: Pick<NostrEvent, 'tags'>): string | undefined {
  let fallback: string | undefined;
  for (const [name, value, , marker] of event.tags) {
    if (name !== 'e' || !value) continue;
    if (marker === 'reply') return value;
    fallback = value;
  }
  return fallback;
}
