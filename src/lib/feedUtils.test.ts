import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

import {
  filterCommentSpamEvents,
  filterCoordinatedDuplicateSpamEvents,
  getPaginationCursor,
  getBlockedFeedAuthorPubkeys,
  isBlockedFeedDomainEvent,
  isPhishingLinkEvent,
  partitionCommentSpamEvents,
  selectFeedItemsWithSeed,
  shouldHideFeedEvent,
} from './feedUtils';

function ev(created_at: number, content = '', pubkey = 'y'.repeat(64)): NostrEvent {
  return {
    id: `id-${created_at}-${pubkey.slice(0, 4)}`,
    pubkey,
    created_at,
    kind: 1,
    tags: [],
    content,
    sig: 'z'.repeat(128),
  };
}

const DAY = 86_400;

describe('getPaginationCursor', () => {
  it('returns now for an empty page', () => {
    const before = Math.floor(Date.now() / 1000);
    expect(getPaginationCursor([])).toBeGreaterThanOrEqual(before);
  });

  it('returns the single event timestamp for a one-event page', () => {
    expect(getPaginationCursor([ev(123)])).toBe(123);
  });

  it('returns the oldest timestamp for a dense page', () => {
    // 10 events, 1 minute apart — no stragglers possible.
    const base = 1_800_000_000;
    const events = Array.from({ length: 10 }, (_, i) => ev(base - i * 60));
    expect(getPaginationCursor(events)).toBe(base - 9 * 60);
  });

  it('advances at least half the page on a sparse feed (daily posters)', () => {
    // Regression: the old 6h-gap rule cut at the first gap below the NEWEST
    // event, collapsing the cursor to the top of the page — each subsequent
    // page re-fetched the same events and the feed stalled after ~2 pages.
    const base = 1_800_000_000;
    const events = Array.from({ length: 45 }, (_, i) => ev(base - i * DAY));
    const cursor = getPaginationCursor(events);
    // Every consecutive pair is ≥6h apart; the first gap with ≥half the page
    // above it is at index 22 → cursor 22 days back.
    expect(cursor).toBe(base - 22 * DAY);
    // The next page (until = cursor - 1) re-fetches the 22 older events as
    // duplicates and continues further back — progress, not a stall.
    const nextPageOverlap = events.filter((e) => e.created_at <= cursor - 1).length;
    expect(nextPageOverlap).toBe(22);
  });

  it('ignores a small straggler tail instead of jumping to it', () => {
    // 27 recent events plus 3 ancient events from an out-of-sync relay.
    const base = 1_800_000_000;
    const recent = Array.from({ length: 27 }, (_, i) => ev(base - i * 60));
    const ancient = [ev(base - 400 * DAY), ev(base - 401 * DAY), ev(base - 402 * DAY)];
    const cursor = getPaginationCursor([...recent, ...ancient]);
    // 30 events → index 27 → the first ancient event, not the oldest one.
    expect(cursor).toBeGreaterThan(base - 2 * DAY);
  });
});

describe('feed event filtering', () => {
  it('does not hide an ordinary text note', () => {
    expect(shouldHideFeedEvent(ev(123))).toBe(false);
  });

  it('hides blocked-domain account markers while keeping ordinary links', () => {
    expect(shouldHideFeedEvent({
      ...ev(123),
      content: '@pausanias@nostrmag.com',
    })).toBe(true);
    expect(shouldHideFeedEvent({
      ...ev(123),
      tags: [['r', 'https://www.nostrmag.com/story']],
    })).toBe(false);
    expect(isBlockedFeedDomainEvent({
      ...ev(123),
      content: 'Read a syndicated story at https://nostrmag.com/example',
    })).toBe(false);
  });

  it('blocks every NIP-05 username ending in @nostrmag.com', () => {
    const madrid = {
      ...ev(123),
      kind: 0,
      pubkey: 'a'.repeat(64),
      content: JSON.stringify({ nip05: 'madrid@nostrmag.com' }),
    };
    const futureAccount = {
      ...ev(124),
      kind: 0,
      pubkey: 'b'.repeat(64),
      content: JSON.stringify({ nip05: 'anything@news.nostrmag.com' }),
    };
    const ordinary = {
      ...ev(125),
      kind: 0,
      pubkey: 'c'.repeat(64),
      content: JSON.stringify({ nip05: 'writer@example.com' }),
    };

    expect(getBlockedFeedAuthorPubkeys([madrid, futureAccount, ordinary])).toEqual(
      new Set([madrid.pubkey, futureAccount.pubkey]),
    );
  });
});

describe('phishing link filtering', () => {
  const SOL_SPAM = '🪂 Live SOL Airdrop! Check if your Solana wallet qualifies for the latest reward pool. Claim now: ai.solhub.cc';

  it('hides a post that links to a known phishing domain, with or without a scheme', () => {
    expect(isPhishingLinkEvent(ev(123, 'Claim now: ai.solhub.cc'))).toBe(true);
    expect(isPhishingLinkEvent(ev(123, 'Check eligibility: https://ai.evmnest.cc/claim'))).toBe(true);
    // Subdomains of a listed domain are the same campaign infrastructure.
    expect(isPhishingLinkEvent(ev(123, 'Verify here: www.solhub.cc/x'))).toBe(true);
  });

  it('keeps ordinary links and look-alike hostnames', () => {
    expect(isPhishingLinkEvent(ev(123, 'Read this: https://example.com/solhub'))).toBe(false);
    // A suffix collision must not match: "notsolhub.cc" is a different domain.
    expect(isPhishingLinkEvent(ev(123, 'Read this: https://notsolhub.cc/claim'))).toBe(false);
  });

  it('keeps a reply that warns about the scam', () => {
    const warning = ev(123, 'This is a phishing scam — do not click solhub.cc, it drains your wallet.');
    expect(isPhishingLinkEvent(warning)).toBe(false);
    expect(filterCommentSpamEvents([warning])).toHaveLength(1);
  });

  it('catches defanged and tag-only phishing links', () => {
    expect(isPhishingLinkEvent(ev(123, 'Claim now: solhub[.]cc'))).toBe(true);
    expect(isPhishingLinkEvent(ev(123, 'Claim now: solhub。cc'))).toBe(true);
    expect(isBlockedFeedDomainEvent({
      ...ev(123, 'Claim now'),
      tags: [['r', 'https://ai.evmnest.cc/claim']],
    })).toBe(true);
  });

  it('catches look-alike letters in the domain and the copy', () => {
    // Cyrillic "о" and "с" in place of Latin "o"/"c".
    expect(isPhishingLinkEvent(ev(123, 'Clаim now: sоlhub.cc'))).toBe(true);
    expect(isPhishingLinkEvent(ev(123, 'Claim now: еvmnest.cc'))).toBe(true);
  });

  it('hides phishing replies on every surface that renders feed events', () => {
    expect(shouldHideFeedEvent(ev(123, SOL_SPAM))).toBe(true);
    expect(isBlockedFeedDomainEvent(ev(123, SOL_SPAM))).toBe(true);
    expect(filterCommentSpamEvents([ev(123, SOL_SPAM)])).toHaveLength(0);
  });

  it('leaves an unrelated reply untouched', () => {
    const reply = ev(123, 'That is a great point, thanks for writing it up.');
    expect(filterCommentSpamEvents([reply])).toEqual([reply]);
  });
});

describe('coordinated campaign filtering', () => {
  const now = 1_800_000_000;
  const BODIES = [
    '🪂 Live SOL Airdrop! Check if your Solana wallet qualifies for the latest reward pool. Claim now: ai.solhub.cc',
    '🔥 Solana Reward Alert: Audit your past transactions and claim your SOL. Scan wallet: solhub.cc',
    '🚨 Wallet Snapshot Ready: Instant check for active Ethereum wallets. Check eligibility: https://ai.evmnest.cc',
    '⚡️ Claim your ETH Bonus! Check if your wallet qualifies for the latest reward pool. Claim now: evmnest.cc/claim',
  ];

  /** One campaign reply from a distinct nameless key, targeting a distinct person. */
  function campaignReply(index: number): NostrEvent {
    const event = ev(now - index * 30, BODIES[index % BODIES.length], `${'a'.repeat(59)}${index.toString().padStart(5, '0')}`.slice(0, 64));
    event.tags = [['e', `${'e'.repeat(59)}${index.toString().padStart(5, '0')}`.slice(0, 64), '', 'root']];
    return event;
  }

  it('hides a burst of differently-worded replies pushing one host at different people', () => {
    const replies = [
      '🪂 Live SOL Airdrop! Check if your wallet qualifies for the latest reward pool. Claim now: ai.solhub.cc',
      '🔥 Reward Alert: Audit your past transactions and claim your SOL. Scan wallet: solhub.cc',
      '🚨 Wallet Snapshot Ready: Instant check for active wallets. Check eligibility: https://solhub.cc',
      '⚡️ Claim your bonus! Check whether you qualify for the latest pool. Claim now: www.solhub.cc/claim',
    ].map((content, i) => {
      const event = campaignReply(i);
      event.content = content;
      return event;
    });
    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(0);
  });

  it('keeps the same replies when only three accounts are involved', () => {
    const replies = BODIES.slice(0, 3).map((_, i) => campaignReply(i));
    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(3);
  });

  it('keeps a single author posting the same text repeatedly', () => {
    const replies = BODIES.map((_, i) => {
      const event = campaignReply(i);
      event.pubkey = 'f'.repeat(64);
      return event;
    });
    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(4);
  });

  it('keeps four people linking one article without airdrop bait', () => {
    const replies = BODIES.map((_, i) => {
      const event = campaignReply(i);
      event.content = `Really worth reading this write-up on wallet design: https://example.com/post-${i}`;
      return event;
    });
    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(4);
  });

  it('keeps four authors sharing a long non-promotional sentence', () => {
    const replies = BODIES.map((_, i) => {
      const event = campaignReply(i);
      event.content = 'Just finished a long run along the river, the weather was perfect this morning.';
      return event;
    });
    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(4);
  });

  it('keeps eight authors paraphrasing a headline with no claim link or bait', () => {
    // A busy topic is not a campaign: wording alone must never hide a post.
    const variants = [
      'BREAKING: Solana network outage halts transactions across major exchanges this morning.',
      'BREAKING: Solana network outage halts trades across major exchanges this morning.',
      'Breaking news: Solana network outage halts transactions at major exchanges today.',
      'BREAKING: Solana chain outage halts transactions across major exchanges today.',
      'BREAKING: Solana network outage stops transactions across major exchanges this morning.',
      'Breaking: Solana network outage halts transactions across large exchanges this morning.',
      'BREAKING: Solana network outage halts transactions across major trading venues this morning.',
      'BREAKING: Solana network outage halts transactions across major exchanges right now.',
    ];
    const replies = variants.map((content, i) => {
      const event = campaignReply(i);
      event.pubkey = `${'a'.repeat(58)}${(10 + i).toString()}`.slice(0, 64);
      event.content = content;
      return event;
    });
    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(8);
  });

  it('keeps the real reported campaign out of the visible set but exposes it for a reveal', () => {
    const { visible, hidden } = partitionCommentSpamEvents(
      BODIES.map((_, i) => campaignReply(i)),
      now,
    );
    expect(visible).toHaveLength(0);
    expect(hidden).toHaveLength(4);
  });

  it('never hides an author you follow, even inside a campaign', () => {
    const replies = [
      '🪂 Live SOL Airdrop! Check if your wallet qualifies for the latest reward pool. Claim now: ai.solhub.cc',
      '🔥 Reward Alert: Audit your past transactions and claim your SOL. Scan wallet: solhub.cc',
      '🚨 Wallet Snapshot Ready: Instant check for active wallets. Check eligibility: https://solhub.cc',
      '⚡️ Claim your bonus! Check whether you qualify for the latest pool. Claim now: www.solhub.cc/claim',
    ].map((content, i) => {
      const event = campaignReply(i);
      event.content = content;
      return event;
    });

    const kept = filterCoordinatedDuplicateSpamEvents(replies, now, {
      protectedPubkeys: new Set([replies[0].pubkey]),
    });
    expect(kept).toHaveLength(1);
    expect(kept[0].id).toBe(replies[0].id);
  });

  it('hides the real reported campaign (13 rotated copies, 2 domains)', () => {
    // Verbatim reply copy reported from a live thread: every line differs, but
    // each one is a CTA + link to one of two claim pages, from a distinct key,
    // at a different person, inside three minutes.
    const REPORTED = [
      '🪂 Live SOL Airdrop!\nCheck if your Solana wallet qualifies for the latest reward pool.\n\nClaim now:\nai.solhub.cc',
      '🔥 Solana Reward Alert:\nAudit your past transactions and claim your SOL.\n\nScan wallet:\nai.solhub.cc',
      '🚨 Wallet Snapshot Ready:\nInstant check for active Ethereum wallets.\n\nCheck eligibility:\nai.evmnest.cc',
      '🚨 SOL Wallet Snapshot Ready:\nInstant AI check for active Solana wallets.\n\nClaim now:\nai.solhub.cc',
      '🪂 Live ETH Airdrop!\nCheck if your wallet qualifies for the latest reward pool.\n\nScan wallet:\nai.evmnest.cc',
      '🪂 Live ETH Airdrop!\nVerify your on-chain activity to claim your allocation.\n\nVerify here:\nai.evmnest.cc',
      '🔥 ETH Reward Alert:\nSee if you are eligible for the distribution.\n\nCheck eligibility:\nai.evmnest.cc',
      '🪂 Live ETH Airdrop!\nCheck if your wallet qualifies for the latest reward pool.\n\nVerify here:\nai.evmnest.cc',
      '🪂 Live SOL Airdrop!\nVerify your on-chain activity to claim your SOL allocation.\n\nVerify here:\nai.solhub.cc',
      '🚨 Wallet Snapshot Ready:\nInstant check for active Ethereum wallets.\n\nParticipate:\nai.evmnest.cc',
      '⚡️ Claim your SOL Bonus!\nVerify your on-chain activity to claim your SOL allocation.\n\nCheck eligibility:\nai.solhub.cc',
      '⚡️ Claim your ETH Bonus!\nCheck if your wallet qualifies for the latest reward pool.\n\nCheck eligibility:\nai.evmnest.cc',
      '🪂 Live ETH Airdrop!\nInstant check for active Ethereum wallets.\n\nCheck eligibility:\nai.evmnest.cc',
    ];

    const replies = REPORTED.map((content, i) => {
      const event = campaignReply(i);
      event.content = content;
      event.created_at = now - (i % 3) * 60;
      return event;
    });

    expect(filterCoordinatedDuplicateSpamEvents(replies, now)).toHaveLength(0);
  });

  it('keeps ordinary replies in the same window as that campaign', () => {
    const legit = [
      'Thanks for the write-up — the escrow section was the part I needed.',
      'Does this work with a hardware signer? I could not find it in the docs.',
      'Nice one! I have been waiting for a proper client-side mute list.',
      'Same question as above: how do you rotate the key safely?',
    ].map((content, i) => {
      const event = campaignReply(i);
      event.content = content;
      return event;
    });

    expect(filterCoordinatedDuplicateSpamEvents(legit, now)).toHaveLength(4);
  });
});

describe('selectFeedItemsWithSeed', () => {
  it('does not show the core-feed cache while a curated topic loads', () => {
    const cachedCoreFeed = ['old core post'];
    expect(selectFeedItemsWithSeed([], cachedCoreFeed, false)).toEqual([]);
    expect(selectFeedItemsWithSeed([], cachedCoreFeed, true)).toEqual(cachedCoreFeed);
  });

  it('always prefers results from the active query', () => {
    expect(selectFeedItemsWithSeed(['topic post'], ['old core post'], false)).toEqual(['topic post']);
  });
});
