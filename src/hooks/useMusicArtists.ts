import { useMemo } from 'react';

import { useCuratedMusicArtists } from '@/hooks/useCuratedMusicArtists';
import { useMusicData, type MusicArtist } from '@/hooks/useMusicData';
import { useMusicRosterArtists } from '@/hooks/useMusicRoster';

/**
 * The shared artist roster used by both `/music` and the home Music feed.
 * Curated artists stay first; the relay roster and artists discovered from
 * recent tracks are appended without duplicates.
 */
export function useMusicArtists(enabled = true) {
  const curatedQuery = useCuratedMusicArtists(enabled);
  const rosterQuery = useMusicRosterArtists(enabled);
  const musicQuery = useMusicData({ enabled });

  const artists = useMemo((): MusicArtist[] => {
    const trackCountByPubkey = new Map(
      musicQuery.artists.map((artist) => [artist.pubkey, artist.trackCount]),
    );
    const seen = new Set<string>();
    const merged: MusicArtist[] = [];

    const push = (pubkey: string) => {
      if (seen.has(pubkey)) return;
      seen.add(pubkey);
      merged.push({ pubkey, trackCount: trackCountByPubkey.get(pubkey) ?? 0 });
    };

    for (const pubkey of curatedQuery.data?.pubkeys ?? []) push(pubkey);
    for (const pubkey of rosterQuery.data?.pubkeys ?? []) push(pubkey);
    // Relays without NIP-50 still contribute anyone the roster query missed.
    for (const artist of musicQuery.artists) push(artist.pubkey);

    return merged;
  }, [curatedQuery.data, rosterQuery.data, musicQuery.artists]);

  return {
    artists,
    isLoading: enabled && artists.length === 0 && (curatedQuery.isLoading || musicQuery.isLoading || rosterQuery.isLoading),
    isError: enabled && artists.length === 0 && (curatedQuery.isError || musicQuery.isError || rosterQuery.isError),
    /** False when the roster read timed out; curated data may still have answered. */
    relayReachable: rosterQuery.data?.relayReachable ?? true,
    isFetching: rosterQuery.isFetching,
    refetch: rosterQuery.refetch,
  };
}
