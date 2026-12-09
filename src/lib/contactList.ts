import type { NostrEvent, NostrFilter, NPool } from '@nostrify/nostrify';

import type { NIndexedDB } from '@nostrify/indexeddb';
import { anySignal, timeoutSignal } from '@/lib/abortSignal';
import { isNostrId } from '@/lib/nostrId';

// ============================================================================
// Centralized kind 3 (contact list) fetch + cache logic.
//
// A kind 3 event is replaceable, so there is exactly one current contact list
// per pubkey. Every hook that displays a follow list shares the same read
// pattern, captured here:
//
//   1. Query the relays for the latest kind 3 of the author.
//   2. On a hit, persist it to the IndexedDB event store and return it.
//   3. On a relay miss, fall back to the cached event from the store rather
//      than treating the contact list as empty/deleted (a miss is almost
//      always a transient relay hiccup, not an intentional erasure).
//
// This is for **display reads** only. Mutations must use `fetchFreshEvent`
// to read-modify-write against the freshest relay copy — see fetchFreshEvent.ts.
// ============================================================================

/** Default per-fetch timeout for contact-list reads. */
const DEFAULT_TIMEOUT = 4000;

/**
 * Fetch the latest kind 3 contact list for `pubkey`.
 *
 * Returns the relay's copy when available (and caches it), otherwise the
 * locally cached copy, otherwise `null`. The `store` is the app-wide event
 * store, typically obtained from `useNostrStorage()`.
 */
export async function fetchContactList(
  nostr: NPool,
  store: NIndexedDB,
  pubkey: string,
  opts: { signal?: AbortSignal; timeout?: number } = {},
): Promise<NostrEvent | null> {
  const { signal, timeout = DEFAULT_TIMEOUT } = opts;

  const querySignal = signal
    ? anySignal([signal, timeoutSignal(timeout)])
    : timeoutSignal(timeout);

  const filter: NostrFilter = { kinds: [3], authors: [pubkey], limit: 1 };

  try {
    const events = await nostr.query([filter], { signal: querySignal });

    // Pick the most recent event in case multiple relays return different
    // versions (common after a follow/unfollow from another device).
    const relayEvent = events.length
      ? events.reduce((latest, current) =>
          current.created_at > latest.created_at ? current : latest,
        )
      : null;

    // Always compare the relay result against the local cache. A relay that
    // returns an older or empty kind 3 must not blank out a newer cached
    // follow list (the root cause of the "my follows disappeared" bug).
    const cached = await readCachedContactList(store, pubkey);

    if (!relayEvent) return cached;
    if (!cached) {
      void store.event(relayEvent);
      return relayEvent;
    }

    const best = cached.created_at > relayEvent.created_at ? cached : relayEvent;
    if (best === relayEvent) {
      void store.event(relayEvent);
    }
    return best;
  } catch (err) {
    // Timeouts / relay errors shouldn't leave the follow list stuck loading.
    // Fall back to the cached copy (if any) so the feed can render.
    console.warn('Failed to fetch contact list from relays:', err);
  }

  // Relay miss or error — fall back to the cached kind 3 event.
  return readCachedContactList(store, pubkey);
}

/**
 * Read the locally cached kind 3 contact list for `pubkey` from the event
 * store, without touching the network. Returns `null` when nothing is cached.
 *
 * Used to render a known follow list instantly on load, before the relay
 * round-trip in `fetchContactList` completes.
 */
export async function readCachedContactList(
  store: NIndexedDB,
  pubkey: string,
): Promise<NostrEvent | null> {
  const [cached] = await store.query([{ kinds: [3], authors: [pubkey] }]);
  return cached ?? null;
}

/**
 * Extract the valid `p` tag pubkeys from a kind 3 event.
 *
 * Malformed (non-hex) pubkeys are dropped — anything but valid hex would crash
 * nip19 encoders in the consumer UI (avatar stacks, follow lists).
 */
export function contactListPubkeys(event: NostrEvent | null | undefined): string[] {
  if (!event) return [];
  return event.tags
    .filter(([name]) => name === 'p')
    .map(([, pk]) => pk)
    .filter(isNostrId);
}

/** Whether a contact list is large enough to produce a useful Follows feed. */
export function hasMinimumFollows(
  event: NostrEvent | null | undefined,
  minimum = 5,
): boolean {
  return new Set(contactListPubkeys(event)).size >= minimum;
}
