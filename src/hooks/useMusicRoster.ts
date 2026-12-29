import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';

import { parseMusicTrack } from '@/lib/musicHelpers';
import { querySearchRelays } from '@/lib/relayQuery';

/**
 * Artists requested from the search relay. `distinct:author` returns at most
 * one track per artist, so this is a roster size, not an event budget.
 */
export const MUSIC_ROSTER_LIMIT = 500;

/**
 * Every artist with a valid track on the search relays, one event per author,
 * newest activity first. NIP-50 `distinct:author` answers the roster question
 * directly, so artists stay listed after their last release leaves the
 * newest-tracks window.
 */
export function useMusicRosterArtists(enabled = true) {
  const { nostr } = useNostr();

  return useQuery<{ pubkeys: string[]; relayReachable: boolean }>({
    queryKey: ['music-roster-artists', MUSIC_ROSTER_LIMIT],
    queryFn: async ({ signal }) => {
      const read = await querySearchRelays(
        nostr,
        [{ kinds: [36787], limit: MUSIC_ROSTER_LIMIT, search: 'distinct:author' }],
        signal,
        12_000,
      );

      // Same validity gate as the rest of the music UI: a track without an
      // audio URL does not make its author an artist. Merge relays and put
      // the most recently active artists first.
      const seen = new Set<string>();
      const pubkeys: string[] = [];
      const newestFirst = [...read.data].sort((a, b) => b.created_at - a.created_at);
      for (const ev of newestFirst) {
        if (seen.has(ev.pubkey) || parseMusicTrack(ev) === null) continue;
        seen.add(ev.pubkey);
        pubkeys.push(ev.pubkey);
      }

      return { pubkeys, relayReachable: read.relayReachable };
    },
    staleTime: 10 * 60 * 1000, // 10 min
    gcTime: 60 * 60 * 1000, // 1 hr
    enabled,
  });
}
