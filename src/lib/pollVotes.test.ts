import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

import { dedupeVotes, pollVoteTotals, tallyVotes } from './pollVotes';

function vote(pubkey: string, options: string[], createdAt = 1000): NostrEvent {
  return {
    id: `${pubkey}-${options.join('-')}-${createdAt}`,
    pubkey,
    kind: 1018,
    created_at: createdAt,
    content: '',
    sig: 'sig',
    tags: options.map((option) => ['response', option]),
  };
}

describe('pollVoteTotals', () => {
  it('counts distinct voters for the headline while tallying every selection', () => {
    const votes = dedupeVotes([
      vote('a', ['one', 'two']),
      vote('b', ['two']),
      vote('c', ['one']),
    ]);

    const totals = pollVoteTotals(votes, 'multiplechoice');

    // Three people voted, but four option selections were made.
    expect(totals.voterCount).toBe(3);
    expect(totals.selectionCount).toBe(4);
    expect(totals.tally.get('one')).toBe(2);
    expect(totals.tally.get('two')).toBe(2);
  });

  it('keeps voter and selection counts equal for single-choice polls', () => {
    const votes = dedupeVotes([
      vote('a', ['one']),
      vote('b', ['two']),
      vote('c', ['two']),
    ]);

    const totals = pollVoteTotals(votes, 'singlechoice');

    expect(totals.voterCount).toBe(3);
    expect(totals.selectionCount).toBe(3);
    expect(Array.from(totals.tally.values()).reduce((sum, n) => sum + n, 0)).toBe(3);
  });

  it('keeps only the latest vote per pubkey when deduplicating', () => {
    const votes = dedupeVotes([
      vote('a', ['one'], 1000),
      vote('a', ['two'], 2000),
      vote('b', ['one'], 1000),
    ]);

    expect(votes).toHaveLength(2);
    const totals = pollVoteTotals(votes, 'singlechoice');
    expect(totals.voterCount).toBe(2);
    expect(totals.tally.get('one')).toBe(1);
    expect(totals.tally.get('two')).toBe(1);
  });
});

describe('tallyVotes', () => {
  it('counts a multi-choice voter once per option, not once per response tag', () => {
    const tally = tallyVotes(
      [vote('a', ['one', 'one', 'two'])],
      'multiplechoice',
    );

    expect(tally.get('one')).toBe(1);
    expect(tally.get('two')).toBe(1);
  });
});
