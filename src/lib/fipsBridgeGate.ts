import { getEventHash, verifyEvent, type Event } from 'nostr-tools';

/**
 * FIPS bridge gate (relay lane).
 *
 * A bridge republishes signed events between a mesh relay and a clearnet
 * relay. The rules are narrow on purpose:
 *
 * - Republish verbatim: the signature is the author's, so the event must pass
 *   signature verification and is forwarded as the exact same object (never
 *   re-signed, re-tagged, or stamped with the bridge's identity).
 * - Bridge only public content: private-message, seal, rumor and gift-wrap
 *   kinds are never mirrored.
 * - Skip events the other side already has (event-id dedupe).
 * - Never bounce an event back to the relay it came from (loop).
 * - Rate-limit republishes over a fixed window.
 *
 * This module is the client-side decision surface for those rules; the actual
 * bridge process lives outside the client.
 */

export type BridgeRefusal =
  | 'same_relay'
  | 'duplicate'
  | 'private_content'
  | 'invalid_event'
  | 'rate_limited';

export type BridgeDecision =
  | { accepted: true }
  | { accepted: false; reason: BridgeRefusal };

/** Private/encrypted kinds that must never be mirrored across a bridge. */
export const PRIVATE_BRIDGE_KINDS: ReadonlySet<number> = new Set([
  4, // NIP-04 encrypted DM
  13, // NIP-59 seal
  14, // NIP-17 rumor
  44, // NIP-44 encrypted DM
  1059, // NIP-59 gift wrap
]);

export interface BridgeContext {
  sourceRelay: string;
  destinationRelay: string;
  seen?: ReadonlySet<string>;
}

function normaliseRelay(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}

function isValidSignedEvent(event: unknown): event is Event {
  if (!event || typeof event !== 'object') return false;
  const e = event as Partial<Event>;
  if (typeof e.id !== 'string' || !/^[0-9a-f]{64}$/i.test(e.id)) return false;
  if (typeof e.pubkey !== 'string' || !/^[0-9a-f]{64}$/i.test(e.pubkey)) return false;
  if (typeof e.kind !== 'number' || !Number.isInteger(e.kind)) return false;
  if (typeof e.created_at !== 'number') return false;
  if (typeof e.content !== 'string') return false;
  if (!Array.isArray(e.tags)) return false;
  if (typeof e.sig !== 'string') return false;
  try {
    // Rebuild from the wire fields only: spreading/passing the caller's object
    // could carry nostr-tools' cached `verified` symbol and skip verification.
    const candidate: Event = {
      id: e.id.toLowerCase(),
      pubkey: e.pubkey.toLowerCase(),
      created_at: e.created_at,
      kind: e.kind,
      tags: e.tags as string[][],
      content: e.content,
      sig: e.sig.toLowerCase(),
    };
    // The id commits to kind/pubkey/created_at/tags/content; verify it too so
    // a tampered body cannot ride on an otherwise valid signature.
    if (getEventHash(candidate) !== candidate.id) return false;
    return verifyEvent(candidate);
  } catch {
    return false;
  }
}

/** Decide whether `event` may be bridged from `sourceRelay` to `destinationRelay`. */
export function gateBridgeEvent(event: unknown, ctx: BridgeContext): BridgeDecision {
  if (!isValidSignedEvent(event)) return { accepted: false, reason: 'invalid_event' };
  if (normaliseRelay(ctx.sourceRelay) === normaliseRelay(ctx.destinationRelay)) {
    return { accepted: false, reason: 'same_relay' };
  }
  if (PRIVATE_BRIDGE_KINDS.has(event.kind)) {
    return { accepted: false, reason: 'private_content' };
  }
  if (ctx.seen?.has(event.id)) return { accepted: false, reason: 'duplicate' };
  return { accepted: true };
}

export interface BridgeForwarderOptions {
  /** Maximum republishes per window (default 60). */
  max?: number;
  /** Fixed rate-limit window in milliseconds (default 60s). */
  windowMs?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

const DEFAULT_MAX = 60;
const DEFAULT_WINDOW_MS = 60_000;

/**
 * Forwarder that applies the bridge gate, records the id only when it actually
 * forwards, and bounds republishes with a fixed window. The forward callback
 * receives the exact event object it was given (no copy, no re-sign).
 */
export class BridgeForwarder {
  private readonly seen = new Set<string>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private windowStart: number | null = null;
  private windowCount = 0;

  constructor(
    private readonly forward: (event: Event) => void,
    options: BridgeForwarderOptions = {},
  ) {
    this.max = options.max ?? DEFAULT_MAX;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
  }

  forwardEvent(
    event: Event,
    sourceRelay: string,
    destinationRelay: string,
  ): BridgeDecision {
    const decision = gateBridgeEvent(event, { sourceRelay, destinationRelay, seen: this.seen });
    if (!decision.accepted) return decision;

    const now = this.now();
    if (this.windowStart === null || now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.windowCount = 0;
    }
    if (this.windowCount >= this.max) return { accepted: false, reason: 'rate_limited' };

    this.seen.add(event.id);
    this.windowCount += 1;
    this.forward(event);
    return decision;
  }

  /** Number of distinct event ids bridged so far (for diagnostics/tests). */
  get seenCount(): number {
    return this.seen.size;
  }
}
