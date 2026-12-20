import { isMeshRelayUrl } from './meshAddress';
import { isAllowedRelayUrl } from './sanitizeUrl';

/**
 * Inbound kind-10002 mesh guard.
 *
 * Syncing the user's NIP-65 relay list from Nostr must not let a `.fips`
 * relay become the only write relay: a mesh relay is an island, so adopting
 * a mesh-only write set would leave the user's relay list unreachable from
 * the public Nostr graph. The handoff rule (docs/FIPS/NOSTR-MODE.md,
 * "Reachability, not federation"): do not let a mesh relay replace the public
 * write relays in NIP-65.
 *
 * This parses kind-10002 `r` tags the same way the sync does and refuses the
 * mesh-only write case before it can overwrite the local relay metadata.
 */

export interface InboundNip65Relay {
  url: string;
  read: boolean;
  write: boolean;
}

export type InboundNip65Verdict =
  | { ok: true; relays: InboundNip65Relay[] }
  | { ok: false; reason: 'mesh_only_write_relays' };

/** Parse kind-10002 `r` tags and reject a mesh-only write set. */
export function parseInboundNip65Relays(
  tags: readonly (readonly string[])[],
): InboundNip65Verdict {
  const relays = tags
    .filter(([name]) => name === 'r')
    .map(([, url, marker]) => ({
      url: (url ?? '').replace(/\/+$/, ''),
      read: !marker || marker === 'read',
      write: !marker || marker === 'write',
    }))
    .filter((relay) => isAllowedRelayUrl(relay.url));

  const writeRelays = relays.filter((relay) => relay.write);
  if (writeRelays.length > 0 && writeRelays.every((relay) => isMeshRelayUrl(relay.url))) {
    return { ok: false, reason: 'mesh_only_write_relays' };
  }
  return { ok: true, relays };
}
