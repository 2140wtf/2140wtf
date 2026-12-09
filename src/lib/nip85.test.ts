import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

import {
  chunkPubkeys,
  HOUSE_TRUST_PROVIDER,
  NIP85_KIND,
  parseRankAssertions,
  parseTrustProvider,
  TRUST_PROVIDER_LIST_KIND,
  WOT_CHUNK_SIZE,
} from '@/lib/nip85';

const PK_A = 'a'.repeat(64);
const PK_B = 'b'.repeat(64);
const PROVIDER = 'd'.repeat(64);

function assertion(
  d: string,
  tags: string[][],
  kind = NIP85_KIND,
  opts: { pubkey?: string; createdAt?: number; id?: string } = {},
): NostrEvent {
  return {
    id: opts.id ?? 'x'.repeat(64),
    pubkey: opts.pubkey ?? 'c'.repeat(64),
    kind,
    created_at: opts.createdAt ?? 1_700_000_000,
    content: '',
    sig: 'y'.repeat(128),
    tags: [['d', d], ...tags],
  };
}

describe('parseRankAssertions', () => {
  it('maps a single assertion to its clamped rank', () => {
    const ranks = parseRankAssertions([assertion(PK_A, [['rank', '87']])]);
    expect(ranks.get(PK_A)).toBe(87);
  });

  it('keeps the newest card per subject instead of a median', () => {
    const ranks = parseRankAssertions([
      assertion(PK_A, [['rank', '90']], NIP85_KIND, { createdAt: 100 }),
      assertion(PK_A, [['rank', '91']], NIP85_KIND, { createdAt: 200 }),
      assertion(PK_A, [['rank', '12']], NIP85_KIND, { createdAt: 150 }),
    ]);
    expect(ranks.get(PK_A)).toBe(91);
  });

  it('only counts cards signed by the selected provider', () => {
    const ranks = parseRankAssertions(
      [
        assertion(PK_A, [['rank', '99']], NIP85_KIND, { pubkey: PROVIDER }),
        assertion(PK_A, [['rank', '5']], NIP85_KIND, { pubkey: 'e'.repeat(64) }),
      ],
      PROVIDER,
    );
    expect(ranks.get(PK_A)).toBe(99);
  });

  it('clamps out-of-range ranks to 0..100', () => {
    const ranks = parseRankAssertions([
      assertion(PK_A, [['rank', '140']]),
      assertion(PK_B, [['rank', '-3']]),
    ]);
    expect(ranks.get(PK_A)).toBe(100);
    expect(ranks.get(PK_B)).toBe(0);
  });

  it('ignores stats-only assertions without a rank tag', () => {
    const ranks = parseRankAssertions([assertion(PK_A, [['followers', '1234']])]);
    expect(ranks.size).toBe(0);
  });

  it('ignores wrong kinds, bad d tags, and non-numeric ranks', () => {
    const ranks = parseRankAssertions([
      assertion(PK_A, [['rank', '50']], 1),
      assertion('not-hex', [['rank', '50']]),
      assertion(PK_B, [['rank', 'high']]),
    ]);
    expect(ranks.size).toBe(0);
  });

  it('scores each d tag independently', () => {
    const ranks = parseRankAssertions([
      assertion(PK_A, [['rank', '80']]),
      assertion(PK_B, [['rank', '20']]),
    ]);
    expect(ranks.get(PK_A)).toBe(80);
    expect(ranks.get(PK_B)).toBe(20);
  });
});

describe('chunkPubkeys', () => {
  it('splits into fixed-size chunks', () => {
    const pubkeys = Array.from({ length: WOT_CHUNK_SIZE * 2 + 1 }, (_, i) => String(i));
    const chunks = chunkPubkeys(pubkeys);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(WOT_CHUNK_SIZE);
    expect(chunks[2]).toHaveLength(1);
  });

  it('returns no chunks for an empty list', () => {
    expect(chunkPubkeys([])).toEqual([]);
  });
});

describe('parseTrustProvider', () => {
  const PROVIDER = 'f'.repeat(64);

  function listEvent(tags: string[][], kind = TRUST_PROVIDER_LIST_KIND): NostrEvent {
    return {
      id: 'x'.repeat(64),
      pubkey: 'c'.repeat(64),
      kind,
      created_at: 1_700_000_000,
      content: '',
      sig: 'y'.repeat(128),
      tags,
    };
  }

  it('reads the rank provider and its relay from a kind 10040', () => {
    expect(
      parseTrustProvider(
        listEvent([
          ['30382:followers', PROVIDER, 'wss://scores.example'],
          ['30382:rank', PROVIDER, 'wss://scores.example'],
        ]),
      ),
    ).toEqual({ pubkey: PROVIDER, relay: 'wss://scores.example' });
  });

  it('ignores provider tags that are not ranks', () => {
    expect(
      parseTrustProvider(listEvent([['30382:followers', PROVIDER, 'wss://scores.example']])),
    ).toBeNull();
  });

  it('rejects a malformed provider pubkey or relay', () => {
    expect(parseTrustProvider(listEvent([['30382:rank', 'not-hex', 'wss://scores.example']]))).toBeNull();
    expect(parseTrustProvider(listEvent([['30382:rank', PROVIDER, 'https://scores.example']]))).toBeNull();
    expect(parseTrustProvider(listEvent([['30382:rank', PROVIDER]]))).toBeNull();
  });

  it('returns null for other kinds and empty events', () => {
    expect(parseTrustProvider(listEvent([['30382:rank', PROVIDER, 'wss://scores.example']], 10002))).toBeNull();
    expect(parseTrustProvider(null)).toBeNull();
    expect(parseTrustProvider(undefined)).toBeNull();
  });

  it('ships a valid house provider', () => {
    expect(HOUSE_TRUST_PROVIDER.pubkey).toMatch(/^[0-9a-f]{64}$/);
    expect(HOUSE_TRUST_PROVIDER.relay).toMatch(/^wss:\/\//);
  });
});
