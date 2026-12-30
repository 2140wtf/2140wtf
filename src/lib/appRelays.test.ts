import { describe, expect, it } from 'vitest';

import {
  APP_CURATED_FEED_RELAYS,
  APP_DM_INBOX_RELAYS,
  APP_INDEXER_RELAYS,
  APP_RELAYS,
  APP_SEARCH_RELAYS,
  NIP46_RELAYS,
  NIP99_RELAYS,
  ZAP_RECEIPT_FALLBACK_RELAYS,
  defaultDmInboxRelayTags,
  defaultNip65RelayTags,
  defaultRelayListPublishRelays,
  getEffectiveRelays,
  isRelayListQueryFilter,
} from './appRelays';
import { BAO_POLL_RELAYS } from '@/hooks/usePollVotes';
import { BOT_DISCOVERY_RELAYS } from '@/hooks/useBotManifests';
import { DEFAULT_DISCOVERY_RELAYS } from '@/baofund/wallet/mintDiscovery';
import { BOOTSTRAP_RELAYS } from '@/baofund/wallet/nip60/relays';

/**
 * Measured dead (scripts/relay-latency-bench.mjs, verified 2026-12-06):
 *  - purplepag.es → HTTP 502 on every connect
 *  - nostr-relay.psfoundation.info → never sends EOSE (8s query abort)
 *  - relay.ditto.pub → HTTP 502
 *  - relay.damus.io → HTTP 503
 *  - relay.nostr.band → WebSocket handshake times out
 * A relay that never EOSEs holds every grouped pool query until the abort.
 * If one is expected back, re-add it only after it passes the bench script.
 */
const MEASURED_DEAD = [
  'wss://purplepag.es',
  'wss://nostr-relay.psfoundation.info',
  'wss://relay.ditto.pub',
  'wss://relay.damus.io',
  'wss://relay.nostr.band',
];

describe('Measured-dead relay exclusion across every app list', () => {
  const normalize = (url: string) => url.toLowerCase().replace(/\/+$/, '');

  const LISTS: Array<[string, readonly string[]]> = [
    ['APP_RELAYS', APP_RELAYS.relays.map((r) => r.url)],
    ['APP_SEARCH_RELAYS', APP_SEARCH_RELAYS],
    ['APP_CURATED_FEED_RELAYS', APP_CURATED_FEED_RELAYS],
    ['NIP99_RELAYS', NIP99_RELAYS],
    ['ZAP_RECEIPT_FALLBACK_RELAYS', ZAP_RECEIPT_FALLBACK_RELAYS],
    ['DEFAULT_DISCOVERY_RELAYS', DEFAULT_DISCOVERY_RELAYS],
    ['BOOTSTRAP_RELAYS', BOOTSTRAP_RELAYS],
    ['BOT_DISCOVERY_RELAYS', BOT_DISCOVERY_RELAYS],
    ['BAO_POLL_RELAYS', BAO_POLL_RELAYS],
  ];

  it.each(LISTS)('%s contains no measured-dead relays', (_name, urls) => {
    const normalized = urls.map(normalize);
    for (const dead of MEASURED_DEAD) {
      expect(normalized).not.toContain(dead);
    }
  });
});

describe('APP_RELAYS', () => {
  it('contains no measured-dead relays (feed-latency regression guard)', () => {
    const urls = APP_RELAYS.relays.map((r) => r.url.toLowerCase().replace(/\/+$/, ''));
    for (const dead of MEASURED_DEAD) {
      expect(urls).not.toContain(dead);
    }
  });

  it('keeps a small Amethyst-style default set of three healthy relays', () => {
    expect(APP_RELAYS.relays.map((r) => r.url)).toEqual([
      'wss://relay.primal.net/',
      'wss://nos.lol/',
      'wss://relay.dreamith.to/',
    ]);
    for (const relay of APP_RELAYS.relays) {
      expect(relay.read).toBe(true);
      expect(relay.write).toBe(true);
    }
  });

  it('every relay is wss, flag-typed, and unique after normalization', () => {
    const seen = new Set<string>();
    for (const r of APP_RELAYS.relays) {
      expect(r.url).toMatch(/^wss:\/\//);
      expect(typeof r.read).toBe('boolean');
      expect(typeof r.write).toBe('boolean');
      const norm = r.url.toLowerCase().replace(/\/+$/, '');
      expect(seen.has(norm)).toBe(false);
      seen.add(norm);
    }
    expect(APP_RELAYS.relays.length).toBe(3);
  });
});

describe('relay roles stay separate', () => {
  it('NIP-46 has its own dedicated signer relays, not content relays', () => {
    expect(NIP46_RELAYS).toEqual([
      'wss://relay.nip46.com/',
      'wss://nrs.primal.net/',
      'wss://bucket.coracle.social/',
    ]);
    const content = new Set(APP_RELAYS.relays.map((r) => r.url));
    for (const url of NIP46_RELAYS) expect(content.has(url)).toBe(false);
  });

  it('NIP-65 indexers and default DM inbox relays are distinct healthy lists', () => {
    expect(APP_INDEXER_RELAYS).toEqual([
      'wss://indexer.coracle.social/',
      'wss://directory.yabu.me/',
      'wss://profiles.nostr1.com/',
    ]);
    expect(APP_DM_INBOX_RELAYS).toEqual([
      'wss://relay.dreamith.to/',
      'wss://relay.primal.net/',
      'wss://nos.lol/',
    ]);
    expect(defaultDmInboxRelayTags()).toEqual(APP_DM_INBOX_RELAYS.map((url) => ['relay', url]));
  });

  it('default kind-10002 tags mark read/write relays correctly', () => {
    expect(defaultNip65RelayTags()).toEqual([
      ['r', 'wss://relay.primal.net/'],
      ['r', 'wss://nos.lol/'],
      ['r', 'wss://relay.dreamith.to/'],
    ]);
  });

  it('bootstrap relay-list publish set includes write relays and indexers', () => {
    expect(defaultRelayListPublishRelays()).toEqual([
      'wss://relay.primal.net/',
      'wss://nos.lol/',
      'wss://relay.dreamith.to/',
      ...APP_INDEXER_RELAYS,
    ]);
  });

  it('recognizes NIP-65 relay-list query filters only', () => {
    expect(isRelayListQueryFilter({ kinds: [10002], authors: ['a'] })).toBe(true);
    expect(isRelayListQueryFilter({ kinds: [10002, 0], authors: ['a'] })).toBe(false);
    expect(isRelayListQueryFilter({ kinds: [1], limit: 1 })).toBe(false);
  });
});

describe('getEffectiveRelays', () => {
  const personal = {
    relays: [{ url: 'wss://my-relay.example/', read: true, write: true }],
    updatedAt: 123,
  };
  const empty = { relays: [], updatedAt: 0 };

  it('uses the personal NIP-65 list instead of app defaults when present', () => {
    const effective = getEffectiveRelays(personal, true, true);
    expect(effective.relays).toEqual(personal.relays);
    expect(effective.updatedAt).toBe(123);
  });

  it('falls back to app relays when there is no personal list', () => {
    const effective = getEffectiveRelays(empty, true, true);
    expect(effective.relays).toEqual(APP_RELAYS.relays);
  });

  it('uses app relays when personal relays are disabled, and respects both-off', () => {
    expect(getEffectiveRelays(personal, true, false).relays).toEqual(APP_RELAYS.relays);
    expect(getEffectiveRelays(personal, false, true).relays).toEqual(personal.relays);
    expect(getEffectiveRelays(personal, false, false).relays).toEqual([]);
  });
});

describe('AUTH-gated relay exclusions (user-requested policy)', () => {
  // *.nostr.land and nostr.wine AUTH-gate real traffic: anonymous queries get
  // an AUTH challenge instead of events, so grouped pool queries stall until
  // abort. Keep every app relay list free of them.
  const AUTH_GATED = [/nostr\.land/, /nostr\.wine/];

  it.each([
    ['APP_RELAYS', () => APP_RELAYS.relays.map((r) => r.url)],
    ['NIP99_RELAYS', () => NIP99_RELAYS],
    ['BAO_POLL_RELAYS', () => BAO_POLL_RELAYS],
  ])('%s contains no AUTH-gated relays', (_name, urls) => {
    for (const url of urls()) {
      for (const pattern of AUTH_GATED) {
        expect(url).not.toMatch(pattern);
      }
    }
  });
});

describe('BAO poll relay defaults', () => {
  it('uses the canonical relay.bao.markets host, not the retired alias', () => {
    expect(BAO_POLL_RELAYS).toContain('wss://relay.bao.markets');
    expect(BAO_POLL_RELAYS).not.toContain('wss://relay.bao.network');
  });
});
