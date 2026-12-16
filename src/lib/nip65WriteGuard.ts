import { isMeshRelayUrl } from './meshAddress';

/**
 * NIP-65 write-relay guard for FIPS mesh relays.
 *
 * A FIPS mesh relay is an island: only a device running a FIPS node can reach
 * `ws://<npub>.fips`, so a kind-10002 whose write relays are all mesh-addressed
 * makes the user's relay list unreachable from the public Nostr graph. The
 * handoff rule (docs/FIPS/NOSTR-MODE.md, "Reachability, not federation"):
 * "do not let a mesh relay replace the public write relays in NIP-65".
 *
 * A mesh relay stays allowed as an ADDITIONAL write relay, or read-only; only
 * the mesh-only write set is refused.
 */

export interface Nip65RelayEntry {
  url: string;
  read?: boolean;
  write: boolean;
}

export type Nip65WriteVerdict = { ok: true } | { ok: false; reason: 'mesh_only_write_relays' };

export function checkNip65WriteRelays(relays: readonly Nip65RelayEntry[]): Nip65WriteVerdict {
  const writeRelays = relays.filter((relay) => relay.write);
  if (writeRelays.length === 0) return { ok: true };
  if (writeRelays.every((relay) => isMeshRelayUrl(relay.url))) {
    return { ok: false, reason: 'mesh_only_write_relays' };
  }
  return { ok: true };
}
