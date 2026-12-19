/**
 * Relay-message replay gate (FIPS relay lane).
 *
 * A relay message carries a message id. The first time an id is seen, the
 * message is carried; any later message carrying the same id is refused with a
 * typed reason (`replayed`) and is never forwarded again. The decision is a
 * pure function over the set of already-seen ids, and the forwarder records
 * the id only when it actually forwards, so a refused message cannot poison
 * the ledger.
 */

export type RelayReplayDecision =
  | { accepted: true }
  | { accepted: false; reason: 'replayed' | 'invalid_id' };

/** A message id is a non-empty string of at most 256 characters. */
export function isValidMessageId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 256;
}

/** Decide whether `id` may be forwarded given the `seen` set. */
export function gateReplayMessage(
  id: unknown,
  seen: ReadonlySet<string>,
): RelayReplayDecision {
  if (!isValidMessageId(id)) return { accepted: false, reason: 'invalid_id' };
  if (seen.has(id)) return { accepted: false, reason: 'replayed' };
  return { accepted: true };
}

/**
 * Forwarder that drops a replayed id exactly once (the first occurrence
 * forwards; every later one is refused and never reaches the transport) and
 * still relays a fresh id.
 */
export class ReplayForwarder {
  private readonly seen = new Set<string>();

  constructor(private readonly forward: (message: unknown) => void) {}

  forwardMessage(id: unknown, message: unknown): RelayReplayDecision {
    const decision = gateReplayMessage(id, this.seen);
    if (decision.accepted) {
      this.seen.add(id as string);
      this.forward(message);
    }
    return decision;
  }

  /** Number of distinct ids carried so far (for diagnostics/tests). */
  get seenCount(): number {
    return this.seen.size;
  }
}
