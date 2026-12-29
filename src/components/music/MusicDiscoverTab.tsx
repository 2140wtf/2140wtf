import { useState, useMemo } from 'react';
import { Music } from 'lucide-react';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { parseMusicTrack } from '@/lib/musicHelpers';
import { getExtraKindDef } from '@/lib/extraKinds';
import { querySearchRelays, queryWithReachability } from '@/lib/relayQuery';
import { useCuratedMusicArtists } from '@/hooks/useCuratedMusicArtists';
import { useMusicRosterArtists } from '@/hooks/useMusicRoster';
import { useFeaturedMusicTracks } from '@/hooks/useFeaturedMusicTracks';
import { useMusicCuratorFollows } from '@/hooks/useMusicCuratorFollows';
import { useMusicData } from '@/hooks/useMusicData';
import { useMusicPlaylists } from '@/hooks/useMusicPlaylists';
import { useFollowList } from '@/hooks/useFollowActions';
import { SectionHeader } from '@/components/discovery/SectionHeader';
import { HorizontalScroll } from '@/components/discovery/HorizontalScroll';
import { TagChips } from '@/components/discovery/TagChips';
import { ProfileCard, ProfileCardSkeleton } from '@/components/discovery/ProfileCard';
import { ContentCTACard } from '@/components/discovery/ContentCTACard';
import { MusicSortFilterBar, type MusicSort, type MusicScope } from './MusicSortFilterBar';
import { MusicHeroCard, MusicHeroCardSkeleton } from './MusicHeroCard';
import { MusicTrackCard, MusicTrackCardSkeleton } from './MusicTrackCard';
import { MusicTrackRow, MusicTrackRowSkeleton } from './MusicTrackRow';
import { MusicPlaylistCard, MusicPlaylistCardSkeleton } from './MusicPlaylistCard';
import { MusicTrackComposeDialog } from './MusicTrackComposeDialog';
import { FailedReadState } from '@/components/FailedReadState';

const musicDef = getExtraKindDef('music')!;

/** Deadline for the discover "New Tracks" read; the pool resolves empty on timeout. */
const DISCOVER_READ_TIMEOUT_MS = 10_000;

interface NewTracksRead {
  events: NostrEvent[];
  /** False when any attempted read timed out, so an empty result is not a real empty. */
  relayReachable: boolean;
}

interface MusicDiscoverTabProps {
  /** Switch to the Tracks tab. */
  onSwitchToTracks: () => void;
  /** Switch to the Playlists tab. */
  onSwitchToPlaylists: () => void;
  /** Switch to the Artists tab. */
  onSwitchToArtists: () => void;
}

/**
 * The "Discover" tab — the curator's storefront for music discovery.
 *
 * All content is gated through the curator's lists:
 * - Hero + Featured: Hot tracks from curated artists, one per artist (sort:hot distinct:author)
 * - New Tracks: Most recent tracks from curated artists, genre-filterable
 * - Playlists: Playlists from people the curator follows
 * - Artists: Curated artist profile cards
 *
 * Sections (top to bottom):
 * 1. Hero card — #1 hot track from curated artists
 * 2. Featured — Horizontal scroll of next-hottest tracks (one per artist)
 * 3. Artists — Horizontal scroll of curated artist profile cards
 * 4. Playlists — Horizontal scroll of playlists from curator's follows (sort:hot)
 * 5. New Tracks header + sort/scope bar + genre chips
 * 6. New Tracks — Compact track rows with Hot/Top/New sort and Global/Following scope
 * 7. CTA — "Share Your Music on Nostr" card
 */
export function MusicDiscoverTab({ onSwitchToTracks, onSwitchToPlaylists, onSwitchToArtists }: MusicDiscoverTabProps) {
  const { nostr } = useNostr();
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [newTracksSort, setNewTracksSort] = useState<MusicSort>('hot');
  const [newTracksScope, setNewTracksScope] = useState<MusicScope>('global');
  const [uploadOpen, setUploadOpen] = useState(false);

  // Curated artist list (from curator's kind 30000 Listr list). The event has
  // been missing from the relays, leaving only the small built-in fallback —
  // in that case use the live artist roster (newest active first) instead.
  const { data: curatedData } = useCuratedMusicArtists();
  const curatedPubkeys = useMemo(() => curatedData?.pubkeys ?? [], [curatedData]);
  const curatedIsFallback = curatedData?.fromFallback ?? true;
  const { data: roster } = useMusicRosterArtists();
  const discoveryPubkeys = useMemo(() => {
    if (!curatedIsFallback && curatedPubkeys.length > 0) return curatedPubkeys;
    const rosterPubkeys = roster?.pubkeys ?? [];
    return rosterPubkeys.length > 0 ? rosterPubkeys.slice(0, 100) : curatedPubkeys;
  }, [curatedIsFallback, curatedPubkeys, roster]);

  // Featured tracks: hot tracks from the discovery artist pool, one per artist
  // Index 0 = hero (#1 hot track), rest = Featured horizontal scroll
  const { data: featuredTracks, isLoading: isFeaturedLoading } = useFeaturedMusicTracks(discoveryPubkeys);

  // Hero track: the #1 hot track from the discovery artist pool
  const heroTrack = featuredTracks?.[0] ?? null;

  // User's follow list (for Following scope)
  const { data: followData } = useFollowList();
  const followPubkeys = followData?.pubkeys;

  // Determine which authors to query for the New Tracks section
  const newTracksAuthors = newTracksScope === 'following' ? followPubkeys : discoveryPubkeys;

  // Base music data from the discovery artist pool: genres, artist stats
  const {
    tracks: curatedTracks,
    genres,
    isLoading: isTracksLoading,
  } = useMusicData({ authors: discoveryPubkeys, enabled: discoveryPubkeys.length > 0 });

  // New Tracks: sorted query for hot/top via 2140.wtf relay, or chronological for new
  const {
    data: sortedNewTracks,
    isLoading: isSortedLoading,
    isError: isSortedError,
    isFetching: isSortedFetching,
    refetch: refetchSorted,
  } = useQuery<NewTracksRead>({
    queryKey: ['discover-new-tracks', newTracksSort, newTracksScope, newTracksAuthors?.slice().sort().join(',') ?? '', selectedGenre ?? ''],
    queryFn: async ({ signal }) => {
      const deadline = Date.now() + DISCOVER_READ_TIMEOUT_MS;
      let allReachable = true;
      const authors = newTracksAuthors ?? [];

      const run = async (withSearch: boolean, restrictAuthors: boolean): Promise<NostrEvent[]> => {
        const filter: NostrFilter & { search?: string } = { kinds: [36787], limit: 20 };
        if (selectedGenre) filter['#t'] = [selectedGenre];
        if (restrictAuthors && authors.length > 0) filter.authors = authors;
        if (withSearch) filter.search = `sort:${newTracksSort}`;
        const read = withSearch
          ? await querySearchRelays(nostr, [filter], signal, Math.max(1_000, deadline - Date.now()))
          : await queryWithReachability(
              (readSignal) => nostr.query([filter], { signal: readSignal }),
              signal,
              Math.max(1_000, deadline - Date.now()),
            );
        allReachable = allReachable && read.relayReachable;
        return read.data;
      };

      const valid = (events: NostrEvent[]) => events.filter((ev) => parseMusicTrack(ev) !== null).slice(0, 8);
      const withSearch = newTracksSort !== 'new';

      // Preferred: NIP-50 hot/top (or chronological) restricted to the curated
      // artists — then progressively relax so the section is never empty.
      let result = valid(await run(withSearch, true));
      if (result.length === 0) result = valid(await run(withSearch, false)); // drop the author gate
      if (result.length === 0) result = valid(await run(false, false));      // chronological, global
      return { events: result, relayReachable: allReachable };
    },
    staleTime: 5 * 60 * 1000,
    placeholderData: (prev) => prev,
  });

  const newTracks = sortedNewTracks?.events ?? [];
  const isNewTracksLoading = isSortedLoading && !sortedNewTracks;
  const newTracksUnavailable = newTracks.length === 0 && sortedNewTracks?.relayReachable === false;

  // Curator's follow list (Heather's kind 3) — used to filter playlists
  const { data: curatorFollows } = useMusicCuratorFollows();

  // Playlists from people the curator follows, sorted by hot
  const { data: playlists, isLoading: isPlaylistsLoading } = useMusicPlaylists({
    authors: curatorFollows,
    search: 'sort:hot',
    limit: 10,
    enabled: !!curatorFollows && curatorFollows.length > 0,
  });

  // Top genre names for chips (max 12)
  const genreNames = useMemo(() => genres.slice(0, 12).map((g) => g.genre), [genres]);

  // Featured artists: curated list when present, else the live roster, with
  // track counts from the discovery pool query.
  const featuredArtists = useMemo(() => {
    const trackCounts = new Map<string, number>();
    for (const ev of curatedTracks) {
      trackCounts.set(ev.pubkey, (trackCounts.get(ev.pubkey) ?? 0) + 1);
    }
    return discoveryPubkeys.slice(0, 24).map((pk) => ({
      pubkey: pk,
      trackCount: trackCounts.get(pk) ?? 0,
    }));
  }, [discoveryPubkeys, curatedTracks]);

  return (
    <div className="pb-8 space-y-1">
      {/* Hero — #1 hot track from curated artists */}
      {isFeaturedLoading ? (
        <div className="pt-3">
          <MusicHeroCardSkeleton />
        </div>
      ) : heroTrack ? (
        <div className="pt-3">
          <MusicHeroCard event={heroTrack} />
        </div>
      ) : null}

      {/* Featured tracks horizontal scroll (hot, one per artist) */}
      {isFeaturedLoading ? (
        <>
          <SectionHeader title="Featured" />
          <HorizontalScroll>
            {Array.from({ length: 4 }).map((_, i) => (
              <MusicTrackCardSkeleton key={i} />
            ))}
          </HorizontalScroll>
        </>
      ) : featuredTracks && featuredTracks.length > 1 ? (
        <>
          <SectionHeader title="Featured" onSeeAll={onSwitchToTracks} />
          <HorizontalScroll>
            {featuredTracks.slice(1, 8).map((ev) => (
              <MusicTrackCard key={ev.id} event={ev} />
            ))}
          </HorizontalScroll>
        </>
      ) : null}

      {/* Artists horizontal scroll */}
      {(isTracksLoading || featuredArtists.length > 0) && (
        <>
          <SectionHeader title="Artists" onSeeAll={onSwitchToArtists} />
          {isTracksLoading ? (
            <HorizontalScroll>
              {Array.from({ length: 5 }).map((_, i) => (
                <ProfileCardSkeleton key={i} />
              ))}
            </HorizontalScroll>
          ) : (
            <HorizontalScroll>
              {featuredArtists.map((a) => (
                <ProfileCard
                  key={a.pubkey}
                  pubkey={a.pubkey}
                  subtitle={a.trackCount > 0 ? `${a.trackCount} track${a.trackCount !== 1 ? 's' : ''}` : undefined}
                />
              ))}
            </HorizontalScroll>
          )}
        </>
      )}

      {/* Playlists — from people the curator follows, sorted by hot */}
      {(isPlaylistsLoading || (playlists && playlists.length > 0)) && (
        <>
          <SectionHeader title="Playlists" onSeeAll={onSwitchToPlaylists} />
          {isPlaylistsLoading ? (
            <HorizontalScroll>
              {Array.from({ length: 3 }).map((_, i) => (
                <MusicPlaylistCardSkeleton key={i} />
              ))}
            </HorizontalScroll>
          ) : (
            <HorizontalScroll>
              {playlists!.slice(0, 6).map((ev) => (
                <MusicPlaylistCard key={ev.id} event={ev} />
              ))}
            </HorizontalScroll>
          )}
        </>
      )}

      {/* New Tracks — sort/scope filterable */}
      <SectionHeader title="New Tracks" onSeeAll={onSwitchToTracks} />

      <MusicSortFilterBar
        sort={newTracksSort}
        scope={newTracksScope}
        onSortChange={setNewTracksSort}
        onScopeChange={setNewTracksScope}
      />

      {/* Genre chips */}
      {genreNames.length > 0 && (
        <TagChips
          tags={genreNames}
          selected={selectedGenre}
          onSelect={setSelectedGenre}
        />
      )}
      {isSortedError || newTracksUnavailable ? (
        <FailedReadState
          message="Couldn't reach any relay, so new tracks didn't load."
          onRetry={() => { void refetchSorted(); }}
          isRetrying={isSortedFetching}
          className="py-6"
        />
      ) : isNewTracksLoading ? (
        <div>
          {Array.from({ length: 5 }).map((_, i) => (
            <MusicTrackRowSkeleton key={i} />
          ))}
        </div>
      ) : newTracks.length > 0 ? (
        <div>
          {newTracks.map((ev, i) => (
            <MusicTrackRow key={ev.id} event={ev} index={i} />
          ))}
        </div>
      ) : (
        <p className="px-4 py-6 text-sm text-muted-foreground text-center">
          {newTracksScope === 'following'
            ? 'No tracks from people you follow yet.'
            : selectedGenre ? `No ${selectedGenre} tracks found.` : 'No music yet. Check back soon!'}
        </p>
      )}

      {/* CTA */}
      <div className="pt-4">
        <ContentCTACard
          kindDef={musicDef}
          title="Share Your Music on Nostr"
          subtitle="Upload tracks and reach a global audience. Earn sats directly from fans."
          icon={<Music className="size-10" />}
          primaryLabel="Upload track"
          onPrimary={() => setUploadOpen(true)}
          secondaryLabel="Other music apps"
        />
      </div>

      <MusicTrackComposeDialog open={uploadOpen} onOpenChange={setUploadOpen} />
    </div>
  );
}
