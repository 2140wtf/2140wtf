/**
 * FIPS mesh addressing.
 *
 * A FIPS node is addressed by its Nostr npub. The daemon maps every peer to an
 * `fd00::/8` IPv6 address and its resolver answers `<npub>.fips`, so an
 * application reaches a mesh service exactly like a host on a LAN:
 *
 *   ws://npub1….fips:7777
 *
 * FIPS encrypts and authenticates every hop itself (Noise IK at the link,
 * Noise XK end to end), so a mesh relay does not use TLS. `ws://` is therefore
 * correct — not a downgrade — for a `.fips` destination.
 *
 * `.fips` is not a public TLD: only a device running a FIPS node can resolve
 * it, so allowing cleartext WebSockets to it cannot reach the public Internet.
 * It is deliberately narrower than "any private host" — plain `ws://` to a
 * routable hostname stays rejected.
 */

/** True for a `.fips` hostname (`npub1….fips`, `relay.fips`, trailing dot ok). */
export function isFipsHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host.endsWith(".fips")) return false;
  // The suffix must be preceded by at least one non-empty label: a bare
  // ".fips" (or "a..fips") is not a resolvable mesh host.
  const prefix = host.slice(0, -".fips".length);
  if (prefix.length === 0) return false;
  if (prefix.split(".").some((label) => label.length === 0)) return false;
  return true;
}

/** True for an IPv6 literal inside FIPS's `fd00::/8` overlay range. */
export function isFipsIpv6Hostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return /^fd[0-9a-f]{2}:/.test(host);
}

/** True when the host is addressed by the FIPS mesh (name or ULA literal). */
export function isFipsHost(hostname: string): boolean {
  return isFipsHostname(hostname) || isFipsIpv6Hostname(hostname);
}

/** True when `url` is a relay URL addressed over the FIPS mesh. */
export function isMeshRelayUrl(url: string): boolean {
  try {
    return isFipsHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
