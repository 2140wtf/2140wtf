/**
 * FIPS relay message-size gate (FIPS relay lane).
 *
 * A relay message carries a byte length. A message larger than the relay's
 * frame bound is refused with a typed reason (`oversized`) and is never
 * forwarded, so one oversized frame cannot starve the queue or force a
 * multi-megabyte allocation on a constrained peer. The decision is a pure
 * function of the length and the bound.
 */

export const DEFAULT_RELAY_MESSAGE_MAX_BYTES = 65536;

export type RelaySizeDecision =
  | { accepted: true }
  | { accepted: false; reason: 'oversized' | 'invalid_size' };

/** Decide whether a message of `size` bytes may be forwarded. */
export function gateSizeMessage(
  size: unknown,
  maxBytes: number = DEFAULT_RELAY_MESSAGE_MAX_BYTES,
): RelaySizeDecision {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0 || !Number.isInteger(size)) {
    return { accepted: false, reason: 'invalid_size' };
  }
  if (!Number.isFinite(maxBytes) || maxBytes <= 0 || !Number.isInteger(maxBytes)) {
    return { accepted: false, reason: 'invalid_size' };
  }
  if (size > maxBytes) return { accepted: false, reason: 'oversized' };
  return { accepted: true };
}

/**
 * Stateless forwarder: carries a message only when its size is within the bound.
 * The underlying `forward` is never invoked for an oversized message.
 */
export class SizeForwarder {
  constructor(
    private readonly maxBytes: number,
    private readonly forward: (message: unknown) => void,
  ) {}

  forwardMessage(size: number, message: unknown): RelaySizeDecision {
    const decision = gateSizeMessage(size, this.maxBytes);
    if (decision.accepted) this.forward(message);
    return decision;
  }
}
