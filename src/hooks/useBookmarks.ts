import { useNostr } from '@nostrify/react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCurrentUser } from './useCurrentUser';
import { useNostrPublish } from './useNostrPublish';
import { usePublishPreferences } from './usePublishPreferences';
import { useNostrStorage } from './useNostrStorage';
import { toast } from './useToast';
import { fetchFreshEvent } from '@/lib/fetchFreshEvent';
import { queryWithReachability } from '@/lib/relayQuery';

/** Deadline for each bookmark read; the pool resolves partial/empty on timeout. */
const BOOKMARKS_TIMEOUT_MS = 8_000;

/** Hook to manage the user's NIP-51 bookmark list (kind 10003). */
export function useBookmarks() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();
  const { mutateAsync: publishEvent } = useNostrPublish();
  const { isEnabled } = usePublishPreferences();
  const { store } = useNostrStorage();
  const bookmarksEnabled = isEnabled('bookmarks');

  // Query the user's bookmark list (kind 10003 — replaceable event)
  const bookmarkListQuery = useQuery({
    queryKey: ['bookmarks', user?.pubkey],
    queryFn: async ({ signal }) => {
      if (!user) return { event: null, relayReachable: true };
      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [{
              kinds: [10003],
              authors: [user.pubkey],
              limit: 1,
            }],
            { signal: readSignal },
          ),
        signal,
        BOOKMARKS_TIMEOUT_MS,
      );
      return { event: read.data[0] ?? null, relayReachable: read.relayReachable };
    },
    enabled: !!user,
  });

  // Extract bookmarked event IDs from e tags
  const bookmarkedIds: string[] = (bookmarkListQuery.data?.event?.tags ?? [])
    .filter(([name]) => name === 'e')
    .map(([, id]) => id);

  // Query the actual bookmarked events
  const bookmarkedEventsQuery = useQuery({
    queryKey: ['bookmarked-events', bookmarkedIds],
    queryFn: async ({ signal }) => {
      if (bookmarkedIds.length === 0) return { events: [], relayReachable: true };
      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [{
              ids: bookmarkedIds,
              limit: bookmarkedIds.length,
            }],
            { signal: readSignal },
          ),
        signal,
        BOOKMARKS_TIMEOUT_MS,
      );
      // Sort to match bookmark order (most recently bookmarked first — last in tags = most recent)
      const idOrder = [...bookmarkedIds].reverse();
      const events = read.data.sort((a, b) => {
        const aIdx = idOrder.indexOf(a.id);
        const bIdx = idOrder.indexOf(b.id);
        return aIdx - bIdx;
      });
      return { events, relayReachable: read.relayReachable };
    },
    enabled: bookmarkedIds.length > 0,
  });

  /** Check if an event is bookmarked. */
  function isBookmarked(eventId: string): boolean {
    return bookmarkedIds.includes(eventId);
  }

  /**
   * True when either read failed. The page only shows the failure when no
   * events are cached, so a failed background refetch keeps the list visible.
   */
  const isError = bookmarkListQuery.isError || bookmarkedEventsQuery.isError;

  /**
   * Whether the bookmark reads completed before their deadlines. A timed-out
   * read resolves partial/empty, so `false` with zero events means "relays
   * unreachable", not "no bookmarks".
   */
  const relayReachable = bookmarkListQuery.data
    ? bookmarkListQuery.data.relayReachable
      && (bookmarkedIds.length === 0 || (bookmarkedEventsQuery.data?.relayReachable ?? true))
    : undefined;

  /** Re-run both bookmark reads (the events read is a no-op when disabled). */
  async function refetch() {
    await Promise.all([
      bookmarkListQuery.refetch(),
      bookmarkedEventsQuery.refetch(),
    ]);
  }

  /** Toggle bookmark for a given event. */
  const toggleBookmark = useMutation({
    mutationFn: async (eventId: string) => {
      if (!user) throw new Error('User is not logged in');

      // Fetch the freshest kind 10003 from relays before mutating, with the
      // local event store as a fallback floor so a relay miss/timeout cannot
      // wipe the existing bookmark list.
      const prev = await fetchFreshEvent(nostr, {
        kinds: [10003],
        authors: [user.pubkey],
      }, { store });

      const currentTags = prev?.tags ?? [];
      const currentlyBookmarked = currentTags.some(
        ([name, id]) => name === 'e' && id === eventId,
      );

      let newTags: string[][];

      if (currentlyBookmarked) {
        // Remove the bookmark
        newTags = currentTags.filter(
          ([name, id]) => !(name === 'e' && id === eventId)
        );
      } else {
        // Add the bookmark — append to end per NIP-51 recommendation
        newTags = [...currentTags, ['e', eventId]];
      }

      if (!bookmarksEnabled) {
        toast({
          title: 'Bookmarks publishing disabled',
          description: 'Turn on “Bookmarks” in Settings → Privacy & Publishing to sync bookmarks.',
        });
        return;
      }

      await publishEvent({
        kind: 10003,
        content: prev?.content ?? '',
        tags: newTags,
        created_at: Math.floor(Date.now() / 1000),
        prev: prev ?? undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bookmarks', user?.pubkey] });
      queryClient.invalidateQueries({ queryKey: ['bookmarked-events'] });
    },
  });

  return {
    /** The bookmark list event itself. */
    bookmarkList: bookmarkListQuery.data?.event,
    /** Array of bookmarked event IDs. */
    bookmarkedIds,
    /** The actual bookmarked NostrEvents, ordered most-recently-bookmarked first. */
    events: bookmarkedEventsQuery.data?.events ?? [],
    /** Whether the bookmark list is loading. */
    isLoading: bookmarkListQuery.isLoading,
    /** Whether the bookmarked events are loading. */
    isLoadingEvents: bookmarkedEventsQuery.isLoading,
    /** True when either bookmark read failed — an empty list may not be real. */
    isError,
    /**
     * Whether the bookmark reads completed before their deadlines. False with
     * zero events means the relays did not answer in time.
     */
    relayReachable,
    /** Re-run the bookmark list and events reads. */
    refetch,
    /** Check if a specific event ID is bookmarked. */
    isBookmarked,
    /** Toggle a bookmark on/off. Returns a mutation object. */
    toggleBookmark,
  };
}
