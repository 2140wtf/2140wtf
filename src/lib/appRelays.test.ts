import { describe, expect, it } from 'vitest';

import {
  APP_CURATED_FEED_RELAYS,
  APP_RELAYS,
  APP_SEARCH_RELAYS,
  NIP99_RELAYS,
  ZAP_RECEIPT_FALLBACK_RELAYS,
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
    expect(APP_RELAYS.relays.length).toBeGreaterThanOrEqual(8);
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
