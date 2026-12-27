import type { NostrEvent } from '@nostrify/nostrify';
import { verifyEvent } from 'nostr-tools';

import { normalizeMintUrl } from './mintUrl';

export const NUTZAP_INFO_KIND = 10019;

/** Parse a kind:10019 Nutzap info event into the recipient's trusted mints/relays/P2PK pubkey.
 *  When `expectedAuthor` is provided, the event must be authored by that pubkey.
 *
 * Lightweight standalone module so feed/zap-button code can read Nutzap
 * receive info without loading cashu-ts through cashuNip60.
 */
export function parseNutzapInfoEvent(
  event: NostrEvent,
  expectedAuthor?: string,
): { pubkey: string; mints: string[]; relays: string[] } | null {
  if (event.kind !== NUTZAP_INFO_KIND) return null;
  if (!verifyEvent(event)) return null;
  if (expectedAuthor && event.pubkey.toLowerCase() !== expectedAuthor.toLowerCase()) return null;
  const relays: string[] = [];
  const mints: string[] = [];
  let pubkey: string | null = null;
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag.length < 2) continue;
    const [name, value] = tag;
    if (name === 'relay' && typeof value === 'string' && value.trim()) {
      relays.push(value.trim());
    } else if (name === 'mint' && typeof value === 'string') {
      const normalized = normalizeMintUrl(value);
      if (normalized) mints.push(normalized);
    } else if (name === 'pubkey' && typeof value === 'string') {
      const cleaned = value.trim().toLowerCase();
      // Accept both x-only (64) and compressed secp256k1 (66) pubkeys.
      if (/^[0-9a-f]{64}$/.test(cleaned) || /^0[23][0-9a-f]{64}$/.test(cleaned)) {
        pubkey = cleaned;
      }
    }
  }
  if (!pubkey || mints.length === 0) return null;
  return { pubkey, mints: [...new Set(mints)], relays: [...new Set(relays)] };
}
