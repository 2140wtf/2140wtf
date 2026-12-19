import { nip19 } from 'nostr-tools';

/**
 * FIPS node key separation (relay lane).
 *
 * A FIPS node runs under its own keypair (`fips.key`): that key is the node's
 * identity on the mesh. Reusing the user's Nostr key for the node would tie
 * their social identity to the node and turn `fips.key` compromise into key
 * compromise, so the client refuses to treat the user's own key as the node
 * key.
 *
 * This module is the client-side decision surface for that rule: a pure
 * predicate over the node identity and the (optional) user identity. Identities
 * may be hex pubkeys or `npub` strings; both are normalised before comparing.
 * Secret-shaped input (`nsec…`) is refused without being decoded or echoed.
 */

export type FipsNodeKeyRefusal = 'invalid_key' | 'reused_user_key' | 'secret_material';

export type FipsNodeKeyDecision =
  | { accepted: true }
  | { accepted: false; reason: FipsNodeKeyRefusal };

function isSecretShaped(value: string): boolean {
  return value.trim().toLowerCase().startsWith('nsec1');
}

function normalisePubkey(identity: string): string | null {
  const v = identity.trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase();
  if (v.toLowerCase().startsWith('npub1')) {
    try {
      const decoded = nip19.decode(v);
      return decoded.type === 'npub' ? decoded.data.toLowerCase() : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Decide whether `nodeKey` may serve as the FIPS node identity for the user
 * identified by `userKey`. An absent/empty `userKey` means no user identity is
 * known yet, so only the node identity's validity is checked.
 */
export function gateFipsNodeKey(
  nodeKey: string,
  userKey?: string | null,
): FipsNodeKeyDecision {
  if (typeof nodeKey !== 'string' || isSecretShaped(nodeKey)) {
    return { accepted: false, reason: 'secret_material' };
  }
  const node = normalisePubkey(nodeKey);
  if (!node) return { accepted: false, reason: 'invalid_key' };

  if (userKey === undefined || userKey === null || userKey.trim() === '') {
    return { accepted: true };
  }
  const user = normalisePubkey(userKey);
  if (!user) return { accepted: false, reason: 'invalid_key' };

  return node === user ? { accepted: false, reason: 'reused_user_key' } : { accepted: true };
}
