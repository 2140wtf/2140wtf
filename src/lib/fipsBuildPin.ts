/**
 * FIPS build pin gate.
 *
 * The FIPS wire format is not stable across mixed versions: a node running one
 * build may fail to peer or misinterpret frames from another. The handoff
 * rule is to pin one FIPS build per deployment and keep it identical on both
 * ends. A floating tag (`latest`, `main`, …) is not a pin, and two different
 * pins must never be paired.
 *
 * This module is the client-side decision surface for that rule: a pure check
 * over the local and peer build identifiers.
 */

export type FipsBuildPinRefusal = 'missing_pin' | 'unpinned_build' | 'mismatched_build';

export type FipsBuildPinDecision =
  | { accepted: true }
  | { accepted: false; reason: FipsBuildPinRefusal };

const FLOATING_TAG = /^(?:.*:)?(latest|main|master|nightly|edge)$/i;

/** Decide whether `localBuild` and `peerBuild` may peer. */
export function gateFipsBuildPin(localBuild: string, peerBuild: string): FipsBuildPinDecision {
  const local = typeof localBuild === 'string' ? localBuild.trim() : '';
  const peer = typeof peerBuild === 'string' ? peerBuild.trim() : '';
  if (!local || !peer) return { accepted: false, reason: 'missing_pin' };
  if (FLOATING_TAG.test(local) || FLOATING_TAG.test(peer)) {
    return { accepted: false, reason: 'unpinned_build' };
  }
  return local === peer ? { accepted: true } : { accepted: false, reason: 'mismatched_build' };
}
