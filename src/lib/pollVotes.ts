import type { NostrEvent } from '@nostrify/nostrify';

/** Deduplicate votes: keep one per pubkey (latest wins). */
export function dedupeVotes(events: NostrEvent[]): NostrEvent[] {
  const map = new Map<string, NostrEvent>();
  for (const ev of events) {
    const existing = map.get(ev.pubkey);
    if (!existing || ev.created_at > existing.created_at) {
      map.set(ev.pubkey, ev);
    }
  }
  return Array.from(map.values());
}

/** Count selections per option ID from deduplicated vote events. */
export function tallyVotes(
  votes: NostrEvent[],
  pollType: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const vote of votes) {
    const responseTags = vote.tags.filter(([n]) => n === 'response');
    if (pollType === 'singlechoice') {
      // Only first response counts
      const optionId = responseTags[0]?.[1];
      if (optionId) counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
    } else {
      // Multiplechoice: first response per option ID
      const seen = new Set<string>();
      for (const [, optionId] of responseTags) {
        if (optionId && !seen.has(optionId)) {
          seen.add(optionId);
          counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
        }
      }
    }
  }
  return counts;
}

/** Get voter events for a specific option ID. */
export function getVotersForOption(
  votes: NostrEvent[],
  optionId: string,
  pollType: string,
): NostrEvent[] {
  return votes.filter((vote) => {
    const responseTags = vote.tags.filter(([n]) => n === 'response');
    if (pollType === 'singlechoice') {
      return responseTags[0]?.[1] === optionId;
    } else {
      return responseTags.some(([, id]) => id === optionId);
    }
  });
}

export interface PollVoteTotals {
  /** Number of distinct voters — the number shown as “N votes”. */
  voterCount: number;
  /**
   * Total option selections. Equal to voterCount for single-choice polls,
   * but larger for multiple-choice polls (one voter can select several
   * options). Percentages are computed against this so they stay ≤ 100%.
   */
  selectionCount: number;
  /** Selections per option ID. */
  tally: Map<string, number>;
}

/**
 * Summarise a deduped vote list.
 *
 * The headline count is distinct voters (matching the “All” count in the
 * voters modal); the per-option tally counts selections.
 */
export function pollVoteTotals(
  votes: NostrEvent[],
  pollType: string,
): PollVoteTotals {
  const tally = tallyVotes(votes, pollType);
  let selectionCount = 0;
  for (const count of tally.values()) selectionCount += count;
  return { voterCount: votes.length, selectionCount, tally };
}
