import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

import {
  bumpNip85Counter,
  nip85AddrStatsKey,
  nip85EventStatsKey,
  nip85StatsKey,
  restoreNip85Counter,
  type Nip85EventStats,
} from './useNip85Stats';

const STATS_PUBKEY = 'f'.repeat(64);
const EVENT_ID = 'e'.repeat(64);
const AUTHOR = 'a'.repeat(64);

const REGULAR_EVENT = {
  id: EVENT_ID,
  pubkey: AUTHOR,
  kind: 1,
  tags: [],
};

const ADDRESSABLE_EVENT = {
  id: EVENT_ID,
  pubkey: AUTHOR,
  kind: 30023,
  tags: [['d', 'my-article']],
};

const STATS: Nip85EventStats = {
  commentCount: 2,
  repostCount: 3,
  reactionCount: 4,
  zapCount: 5,
  zapAmount: 6000,
};

describe('NIP-85 stats query keys', () => {
  it('keys regular events by event id and stats pubkey', () => {
    expect(nip85StatsKey(EVENT_ID, STATS_PUBKEY, REGULAR_EVENT)).toEqual([
      'nip85-event-stats',
      EVENT_ID,
      STATS_PUBKEY,
    ]);
  });

  it('keys addressable events by their a-tag coordinate', () => {
    expect(nip85StatsKey(EVENT_ID, STATS_PUBKEY, ADDRESSABLE_EVENT)).toEqual([
      'nip85-addr-stats',
      `30023:${AUTHOR}:my-article`,
      STATS_PUBKEY,
    ]);
    expect(nip85AddrStatsKey(`30023:${AUTHOR}:my-article`, STATS_PUBKEY)).toEqual([
      'nip85-addr-stats',
      `30023:${AUTHOR}:my-article`,
      STATS_PUBKEY,
    ]);
  });

  it('keeps statsPubkey undefined when the app has not configured one', () => {
    expect(nip85EventStatsKey(EVENT_ID, undefined)).toEqual([
      'nip85-event-stats',
      EVENT_ID,
      undefined,
    ]);
  });
});

describe('bumpNip85Counter', () => {
  it('increments the counter on the NIP-85 cache key', () => {
    const queryClient = new QueryClient();
    const key = nip85EventStatsKey(EVENT_ID, STATS_PUBKEY);
    queryClient.setQueryData(key, STATS);

    bumpNip85Counter(queryClient, key, 'reactionCount', 1);

    expect(queryClient.getQueryData<Nip85EventStats>(key)?.reactionCount).toBe(5);
  });

  it('restores the previous value on rollback', () => {
    const queryClient = new QueryClient();
    const key = nip85EventStatsKey(EVENT_ID, STATS_PUBKEY);
    queryClient.setQueryData(key, STATS);

    const snapshot = bumpNip85Counter(queryClient, key, 'repostCount', 1);
    expect(queryClient.getQueryData<Nip85EventStats>(key)?.repostCount).toBe(4);

    restoreNip85Counter(queryClient, snapshot);
    expect(queryClient.getQueryData<Nip85EventStats>(key)).toEqual(STATS);
  });

  it('never fabricates a count when the stats cache is empty', () => {
    const queryClient = new QueryClient();
    const key = nip85StatsKey(EVENT_ID, undefined, REGULAR_EVENT);

    bumpNip85Counter(queryClient, key, 'reactionCount', 1);

    expect(queryClient.getQueryData(key)).toBeUndefined();
    // The removed legacy key must stay removed.
    expect(queryClient.getQueryData(['event-stats', EVENT_ID])).toBeUndefined();
  });

  it('does not create stats when the query returned null', () => {
    const queryClient = new QueryClient();
    const key = nip85EventStatsKey(EVENT_ID, STATS_PUBKEY);
    queryClient.setQueryData(key, null);

    bumpNip85Counter(queryClient, key, 'commentCount', 1);

    expect(queryClient.getQueryData(key)).toBeNull();
  });
});
