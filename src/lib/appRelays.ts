import type { RelayMetadata } from '@/contexts/AppContext';

/**
 * Relay used for NIP-50 search, trending, and streaming queries.
 *
 * `wss://relay.ditto.pub` answered 502 on 2026-12-06 and relay.nostr.band
 * stopped completing handshakes, so both were removed from the search set.
 * dreamith and snort both answer NIP-50 `search` today.
 */
export const APP_SEARCH_RELAY = 'wss://relay.dreamith.to/';

/** All 2140.wtf relays used for search, trending, and streaming queries. */
export const APP_SEARCH_RELAYS: string[] = [
  'wss://relay.dreamith.to/',
  'wss://relay.snort.social/',
];

/** Relays used for the curated 2140.wtf account feed. */
export const APP_CURATED_FEED_RELAYS: string[] = [
  'wss://relay.dreamith.to/',
  'wss://relay.primal.net/',
  'wss://nos.lol/',
  'wss://relay.mostr.pub/',
  'wss://offchain.pub/',
  'wss://relay.snort.social/',
  'wss://bitcoiner.social/',
  'wss://nostr.bitcoiner.social/',
];

/** Relay used for Zapstore app metadata (kind 32267) and releases (kind 30063). */
export const ZAPSTORE_RELAY = 'wss://relay.zapstore.dev/';

/**
 * Well-known public relays that LNURL servers commonly publish kind-9735 zap
 * receipts to, merged into the zap request's relay hints and the receipt
 * listener. Dead hosts here cost every zap a timeout.
 */
export const ZAP_RECEIPT_FALLBACK_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.dreamith.to',
  'wss://relay.snort.social',
];

/**
 * Extended relay set for NIP-99 classified listings (kind 30402).
 *
 * Marketplace listings are published to a mix of general relays, BAO's
 * marketplace relay, and relays favoured by NIP-99 clients such as Shopstr.
 * Querying this set on top of the user's configured relays gives the merchant
 * feed the best chance of surfacing active offers.
 */
export const NIP99_RELAYS: string[] = [
  'wss://relay.dreamith.to',
  'wss://relay.noswhere.com',
  'wss://antiprimal.net',
  'wss://relay.primal.net',
  'wss://nos.lol',
  'wss://relay.snort.social',
  'wss://relay.nostr.wirednet.jp',
  'wss://nostr21.com',
  'wss://offchain.pub',
  'wss://bitcoiner.social',
  'wss://nostr.bitcoiner.social',
  // *.nostr.land removed: AUTH-gated for real traffic (the pool would stall on
  // their AUTH challenges) — consistent with the APP_RELAYS exclusion policy.
  'wss://nostr.mom',
  'wss://relay.nostr.bg',
  'wss://relay.0xchat.com',
  'wss://relay.nostrcn.com',
  'wss://relay.nostrview.com',
  'wss://relay.notoshi.io',
  'wss://nostr.slothy.win',
  'wss://relay.nostr.ro',
];

/** Normalize a relay URL for deduplication (lowercase, strip trailing slash). */
function normalizeUrl(url: string): string {
  return url.toLowerCase().replace(/\/+$/, '');
}

/**
 * App default relays that are used as a fallback when the user has no NIP-65 relay list,
 * and can be optionally combined with user relays.
 *
 * NOTE: BAO's relay (wss://relay.bao.markets) is deliberately NOT an app
 * default — the app runs on public relays. ₿AO features that need BAO
 * infrastructure (markets, court, treasury Nutzap info) connect to it
 * explicitly from their own modules.
 */
export const APP_RELAYS: RelayMetadata = {
  relays: [
    { url: 'wss://relay.dreamith.to/', read: true, write: true },
    { url: 'wss://relay.primal.net/', read: false, write: true },
    { url: 'wss://nos.lol/', read: true, write: false },
    // Broad general-purpose relays for better content discovery. Paid/AUTH-
    // gated relays (nostr.land, nostr.wine) and bunker relays (nsecbunker)
    // are deliberately excluded — they reject anonymous traffic.
    { url: 'wss://offchain.pub/', read: true, write: true },
    { url: 'wss://relay.snort.social/', read: true, write: true },
    { url: 'wss://bitcoiner.social/', read: true, write: true },
    { url: 'wss://nostr.bitcoiner.social/', read: true, write: true },
    { url: 'wss://nostr.jcloud.es/', read: true, write: true },
    // Directory/bridge relays: great for profile, relay-list, and contact
    // discovery; read-only here to keep publishes on full-content relays.
    { url: 'wss://relay.mostr.pub/', read: true, write: false },
    // Removed after measurement (scripts/relay-latency-bench.mjs, 2026-09-06):
    // purplepag.es → HTTP 502 on every connect attempt; nostr-relay.
    // psfoundation.info → never sends EOSE (8s query abort). A relay that
    // never EOSEs holds every grouped pool query until the abort, which made
    // the whole feed wait ~8s. Re-add only after it passes the bench.
  ],
  updatedAt: 0,
};

/**
 * Get the effective relay list based on user settings.
 *
 * - `useAppRelays`: when true, the app-default relays are included (first).
 * - `useUserRelays`: when true, the user's personal NIP-65 list is included.
 *
 * When both flags are off the result is empty. When both are on the two lists
 * are merged with app relays first, deduplicated by normalized URL.
 */
export function getEffectiveRelays(
  userRelays: RelayMetadata,
  useAppRelays: boolean,
  useUserRelays: boolean,
): RelayMetadata {
  const seen = new Set<string>();
  const mergedRelays: RelayMetadata['relays'][number][] = [];

  const sources: RelayMetadata['relays'] = [];
  if (useAppRelays) sources.push(...APP_RELAYS.relays);
  if (useUserRelays) sources.push(...userRelays.relays);

  for (const relay of sources) {
    const normalized = normalizeUrl(relay.url);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      mergedRelays.push(relay);
    }
  }

  return {
    relays: mergedRelays,
    updatedAt: userRelays.updatedAt,
  };
}
