import { nip19 } from 'nostr-tools';

/**
 * FIPS peer gate (relay lane).
 *
 * A relay message is carried end to end only when its sender is a peer of this
 * node. A message from an unpeered identity is refused with a typed reason and
 * never forwarded — the mesh must not become a transit for strangers.
 *
 * This is the client-side decision surface for that rule: a pure predicate
 * plus a small forwarder that calls the underlying transport only when the
 * gate accepts. The actual transport lives in the FIPS daemon; this module
 * exists so the rule is testable and consistent.
 */

export type RelayPeerRefusal = 'unpeered' | 'invalid_identity';

export type RelayMessageDecision =
  | { accepted: true }
  | { accepted: false; reason: RelayPeerRefusal };

export type RelayPeerSet = ReadonlySet<string> | readonly string[];

function normaliseIdentity(identity: string): string | null {
  const v = identity.trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase();
  if (v.toLowerCase().startsWith('npub1')) {
    try {
      const decoded = nip19.decode(v);
      return typeof decoded.data === 'string' ? decoded.data.toLowerCase() : null;
    } catch {
      return null;
    }
  }
  return null;
}

function toSet(peers: RelayPeerSet): Set<string> {
  const out = new Set<string>();
  for (const p of peers) {
    const n = normaliseIdentity(p);
    if (n) out.add(n);
  }
  return out;
}

/** Decide whether a relay message from `identity` may be forwarded. */
export function gateRelayMessage(identity: string, peers: RelayPeerSet): RelayMessageDecision {
  const id = normaliseIdentity(identity);
  if (!id) return { accepted: false, reason: 'invalid_identity' };
  return toSet(peers).has(id) ? { accepted: true } : { accepted: false, reason: 'unpeered' };
}

/**
 * Forwarder that carries a message only when its sender is peered. The
 * underlying `forward` is never invoked for a refused sender, so the caller
 * can treat a refused decision as "nothing was sent".
 */
export class RelayForwarder {
  constructor(
    private readonly peers: RelayPeerSet,
    private readonly forward: (message: unknown) => void,
  ) {}

  forwardMessage(identity: string, message: unknown): RelayMessageDecision {
    const decision = gateRelayMessage(identity, this.peers);
    if (decision.accepted) this.forward(message);
    return decision;
  }
}
