import type { NostrFilter } from '@nostrify/nostrify';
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

/**
 * Relays used for the curated 2140.wtf account feed.
 *
 * Kept to the same healthy general-purpose relays as the app defaults. The
 * previous list contained dead/correlated hosts (mostr.pub, offchain.pub and
 * the bitcoiner.social pair) that added timeouts to the curated feed.
 */
export const APP_CURATED_FEED_RELAYS: string[] = [
  'wss://relay.primal.net/',
  'wss://nos.lol/',
  'wss://relay.dreamith.to/',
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
  // offchain.pub, bitcoiner.social, nostr.bitcoiner.social: same host cluster
  // (23.137.254.12) that dropped off anonymously during 2026-12; avoid
  // correlated timeouts in the marketplace fan-out.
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

/**
 * Dedicated NIP-46 (remote signer) transport relays.
 *
 * Kind 24133 requests travel between the client's ephemeral key and the signer
 * (Amber/bunker). These must accept ephemeral writes without AUTH or payment;
 * using the user's content relays here leaks the signer session to unrelated
 * hosts and multiplies connection/failure points. Matches the relay set
 * Amethyst uses for `nostrconnect://` (all three answer today).
 */
export const NIP46_RELAYS: string[] = [
  'wss://relay.nip46.com/',
  'wss://nrs.primal.net/',
  'wss://bucket.coracle.social/',
];

/**
 * Indexer relays that carry NIP-65 kind-10002 relay lists (and other
 * replaceable profile metadata). Used only to discover a user's own relay list
 * — content reads/writes still use that list or APP_RELAYS as fallback.
 */
export const APP_INDEXER_RELAYS: string[] = [
  'wss://indexer.coracle.social/',
  'wss://directory.yabu.me/',
  'wss://profiles.nostr1.com/',
];

/**
 * Default NIP-17 DM inbox relays (kind 10050) published for new accounts.
 * Kept on the same healthy public relays as the default NIP-65 list so
 * senders always have somewhere reliable to deliver gift wraps.
 */
export const APP_DM_INBOX_RELAYS: string[] = [
  'wss://relay.dreamith.to/',
  'wss://relay.primal.net/',
  'wss://nos.lol/',
];

/** Normalize a relay URL for deduplication (lowercase, strip trailing slash). */
function normalizeUrl(url: string): string {
  return url.toLowerCase().replace(/\/+$/, '');
}

/**
 * Healthy default app relays: three independent general-purpose relays used
 * as a new account's default NIP-65 list and as the bootstrap/fallback set
 * when a user has no personal relay list.
 *
 * Removed 2026-12-30 after health/latency checks and correlation review:
 *  - relay.mostr.pub: failed WebSocket handshake (301)
 *  - offchain.pub + bitcoiner.social + nostr.bitcoiner.social: all resolved to
 *    the same IP cluster (23.137.254.12) and disappeared together when that
 *    host went down; correlated failure risk and no extra decentralization
 *  - relay.nostr.band: handshake timeout
 *  - purplepag.es / psfoundation.info: failed older benchmarks
 *  - nostr.land / nostr.wine: AUTH-gated/paid traffic, rejected for anonymous
 *    default use (see AUTH-gated exclusions test).
 *  - BAO's relay (wss://relay.bao.markets) is deliberately NOT an app default:
 *    ₿AO features connect to it explicitly from their own modules.
 */
export const APP_RELAYS: RelayMetadata = {
  relays: [
    { url: 'wss://relay.primal.net/', read: true, write: true },
    { url: 'wss://nos.lol/', read: true, write: true },
    { url: 'wss://relay.dreamith.to/', read: true, write: true },
  ],
  updatedAt: 0,
};

/** NIP-65 `r` tags for the default app relay list (read + write markers). */
export function defaultNip65RelayTags(): string[][] {
  return APP_RELAYS.relays.map(({ url, read, write }) => {
    if (read && write) return ['r', url];
    return ['r', url, read ? 'read' : 'write'];
  });
}

/** NIP-17 kind-10050 `relay` tags for the default DM inbox list. */
export function defaultDmInboxRelayTags(): string[][] {
  return APP_DM_INBOX_RELAYS.map((url) => ['relay', url]);
}

/**
 * Relays used when publishing a new account's bootstrap relay lists (kind
 * 10002 / 10050): the default write relays plus the NIP-65 indexers, so other
 * clients can discover the new npub's outbox/inbox immediately.
 */
export function defaultRelayListPublishRelays(): string[] {
  const writeRelays = APP_RELAYS.relays.filter((r) => r.write).map((r) => r.url);
  return [...new Set([...writeRelays, ...APP_INDEXER_RELAYS])];
}

/** True for a filter that only asks for NIP-65 relay lists. */
export function isRelayListQueryFilter(filter: NostrFilter): boolean {
  return Array.isArray(filter.kinds) && filter.kinds.length > 0 && filter.kinds.every((kind) => kind === 10002);
}

/**
 * Get the effective relay list based on user settings.
 *
 * A user's personal NIP-65 relay list is authoritative when enabled and
 * non-empty — app defaults are NOT merged alongside it (Amethyst/Damus/Primal
 * model). APP_RELAYS is the bootstrap/fallback when the user has no personal
 * list (or personal relays are disabled). Explicit app-relay opt-out still
 * leaves the user list active; both flags off returns an empty set.
 */
export function getEffectiveRelays(
  userRelays: RelayMetadata,
  useAppRelays: boolean,
  useUserRelays: boolean,
): RelayMetadata {
  const seen = new Set<string>();
  const mergedRelays: RelayMetadata['relays'][number][] = [];

  const userList = useUserRelays ? userRelays.relays : [];
  const appList = useAppRelays ? APP_RELAYS.relays : [];
  // A personal list replaces app defaults as the primary read/write set.
  // APP_RELAYS is only the fallback when no personal list is available.
  const sources = userList.length > 0 ? userList : appList;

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
