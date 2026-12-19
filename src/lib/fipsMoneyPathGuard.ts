import { isMeshRelayUrl } from './meshAddress';

/**
 * FIPS money-path guard (relay lane).
 *
 * FIPS is alpha and unaudited, so the mesh is a secondary transport only and
 * must stay off money paths (mint, court signer, key custody). A client that
 * moves money must not point at a mesh relay, and a relay set that carries a
 * money operation must keep a clearnet primary — the mesh can be added as a
 * second transport, never the only one.
 *
 * This module is the client-side decision surface for that rule: pure checks
 * over a relay URL or relay set. It does not open or configure anything.
 */

export type MoneyPathRefusal = 'mesh_not_allowed' | 'mesh_only' | 'no_relay' | 'invalid_url';

export type MoneyPathDecision =
  | { accepted: true }
  | { accepted: false; reason: MoneyPathRefusal };

function isValidRelayUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
  } catch {
    return false;
  }
}

/** Decide whether a single relay URL may be used for a money operation. */
export function gateMoneyPathRelay(url: string): MoneyPathDecision {
  if (!isValidRelayUrl(url)) return { accepted: false, reason: 'invalid_url' };
  if (isMeshRelayUrl(url)) return { accepted: false, reason: 'mesh_not_allowed' };
  return { accepted: true };
}

/**
 * Decide whether a relay set may carry a money operation. The mesh may appear
 * as an extra transport, but at least one clearnet relay must remain.
 */
export function gateMoneyPathRelays(urls: readonly string[]): MoneyPathDecision {
  if (urls.length === 0) return { accepted: false, reason: 'no_relay' };
  if (urls.some((url) => !isValidRelayUrl(url))) {
    return { accepted: false, reason: 'invalid_url' };
  }
  if (urls.some((url) => !isMeshRelayUrl(url))) return { accepted: true };
  return { accepted: false, reason: 'mesh_only' };
}
