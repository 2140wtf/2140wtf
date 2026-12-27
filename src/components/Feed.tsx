import { useState, useEffect, useMemo } from 'react';
import { useInView } from 'react-intersection-observer';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { usePageRefresh } from '@/hooks/usePageRefresh';
import { ComposeBox } from '@/components/ComposeBox';
import { LandingHero } from '@/components/LandingHero';
import { HomeEventNotice } from '@/components/HomeEventNotice';
import { NoteCard } from '@/components/NoteCard';
import { PullToRefresh } from '@/components/PullToRefresh';
import { FeedEmptyState } from '@/components/FeedEmptyState';
import { FailedReadState } from '@/components/FailedReadState';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Heart, Loader2, MapPin, Play, Shield } from 'lucide-react';
import { Link } from 'react-router-dom';
import LoginDialog from '@/components/auth/LoginDialog';
import { useOnboarding } from '@/hooks/useOnboarding';
import { useAppContext } from '@/hooks/useAppContext';
import { useFeed } from '@/hooks/useFeed';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useFeedStream } from '@/hooks/useFeedStream';
import { useFollowList } from '@/hooks/useFollowActions';
import { useMutedAuthorFilter } from '@/hooks/useMutedAuthorFilter';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useFeedSettings } from '@/hooks/useFeedSettings';
import { APP_SEARCH_RELAYS } from '@/lib/appRelays';
import { getStorageKey } from '@/lib/storageKey';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useFeedTab } from '@/hooks/useFeedTab';
import { useInterests } from '@/hooks/useInterests';
import { useMuteList } from '@/hooks/useMuteList';
import { useLoveList } from '@/hooks/useLoveList';
import { useTabFeed } from '@/hooks/useProfileFeed';
import { useTopicAuthors } from '@/hooks/useTopicAuthors';
import { useSavedFeeds } from '@/hooks/useSavedFeeds';
import { useResolveTabFilter } from '@/hooks/useResolveTabFilter';
import { useCuratedAppFeed } from '@/hooks/useCuratedAppFeed';
import { useInfiniteHotFeed } from '@/hooks/useTrending';
import { useStickyFeedItems } from '@/hooks/useStickyFeedItems';
import { getEnabledFeedKinds } from '@/lib/extraKinds';
import { queryWithReachability, type RelayReadResult } from '@/lib/relayQuery';
import { eventToMediaItem } from '@/lib/mediaUtils';
import { tryNeventEncode } from '@/lib/safeNip19';
import { SafeImage } from '@/components/SafeImage';

import { feedItemKey, isRepostKind, selectFeedItemsWithSeed, shouldHideFeedEvent } from '@/lib/feedUtils';
import { FEED_TOPICS, getFeedTopic, isFeedTopicId } from '@/lib/feedTopics';
import { isEventMuted } from '@/lib/muteHelpers';
import { cn } from '@/lib/utils';
import { NewPostsPill } from '@/components/NewPostsPill';
import { SubHeaderBar } from '@/components/SubHeaderBar';
import { WotFilterBar } from '@/components/WotFilterBar';
import { useWotFilterSetting } from '@/hooks/useWotFilterSetting';
import { useWotRanks } from '@/hooks/useWotRanks';
import { ARC_OVERHANG_PX } from '@/components/ArcBackground';
import { TabButton } from '@/components/TabButton';
import { CurateFeedDropdown } from '@/components/CurateFeedDropdown';
import { FeedTabManager } from '@/components/FeedTabManager';
import { useFeedTabLayout } from '@/hooks/useFeedTabLayout';
import type { FeedItem } from '@/lib/feedUtils';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import type { SavedFeed } from '@/contexts/AppContext';

type CoreFeedTab = 'all' | 'follows' | 'loved' | 'global' | 'communities' | 'app';
type FeedTab = CoreFeedTab | string; // string = saved feed id

interface FeedProps {
  /** Override the kinds list instead of using feed settings. */
  kinds?: number[];
  /** Additional tag filters to apply (e.g. `{ '#t': ['art'] }`). */
  tagFilters?: Record<string, string[]>;
  /** Header element rendered above the tabs (e.g. back-arrow + title). */
  header?: React.ReactNode;
  /** Hide the compose box (used on kind-specific pages). */
  hideCompose?: boolean;
  /** Message shown when the feed is empty. */
  emptyMessage?: string;
  /** Unique identifier for this feed page, used to persist the active tab in sessionStorage. Defaults to 'home'. */
  feedId?: string;
  /**
   * On kind/tag-specific pages, default to the Global tab (labeled "All") and
   * render it before Follows. Used by the client feed page.
   */
  globalFirst?: boolean;
  /** Render items in a two-column grid (used for visual feeds like Art). */
  grid?: boolean;
  /** Optional keyword filter applied client-side to the rendered items. */
  searchQuery?: string;
  /** Poll-type filter: all, zap-only (kind 6969), or regular (kind 1068). */
  pollFilter?: 'all' | 'zap' | 'regular';
  /** Render an explicit "Load more" button instead of infinite scroll. */
  showLoadMoreButton?: boolean;
}

export function Feed({ kinds, tagFilters, header, hideCompose, emptyMessage, feedId = 'home', globalFirst, grid, searchQuery, pollFilter, showLoadMoreButton }: FeedProps = {}) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { muteItems } = useMuteList();
  const { lovedPubkeys } = useLoveList();
  const { savedFeeds } = useSavedFeeds();
  const { hashtags } = useInterests();
  const { hashtags: geotags } = useInterests('g');
  const { data: followData } = useFollowList();
  const { excludeMuted } = useMutedAuthorFilter();
  const isOnline = useIsOnline();
  const { feedSettings } = useFeedSettings();
  const defaultKinds = useMemo(() => getEnabledFeedKinds(feedSettings), [feedSettings]);

  const showAppFeed = (() => {
    try {
      const stored = localStorage.getItem(getStorageKey(config.appId, 'showAppFeed'));
      return stored !== null ? stored === 'true' : true;
    } catch {
      return true;
    }
  })();

  const showCommunityFeed = (() => {
    try {
      const stored = localStorage.getItem(getStorageKey(config.appId, 'showCommunityFeed'));
      return stored !== null ? stored === 'true' : false;
    } catch {
      return false;
    }
  })();

  const communityLabel = (() => {
    try {
      const stored = localStorage.getItem(getStorageKey(config.appId, 'community'));
      if (stored) {
        const community = JSON.parse(stored);
        return community.label || 'Community';
      }
    } catch {
      // Fall through
    }
    return 'Community';
  })();

  const managedTabDefinitions = useMemo(
    () => [
      { id: 'follows', label: 'Follows' },
      { id: 'app', label: config.appName },
      { id: 'all', label: 'ALL' },
      ...FEED_TOPICS.map(({ id, label }) => ({ id, label })),
    ],
    [config.appName],
  );
  const managedTabIds = useMemo(() => managedTabDefinitions.map(({ id }) => id), [managedTabDefinitions]);
  const tabLayout = useFeedTabLayout(managedTabIds);
  const visibleManagedTabIds = tabLayout.layout.order.filter(
    (id) => !tabLayout.layout.hidden.includes(id),
  );
  const feedControlsAnchorId = visibleManagedTabIds.includes('app') ? 'app' : visibleManagedTabIds[0];

  // Users with no follows land on the ALL feed (the 2140.wtf mixed feed with
  // global discovery) instead of an empty Follows timeline. Users with follows
  // keep the Follows default; the hook re-reads once the follow list loads.
  const hasFollows = (followData?.pubkeys?.length ?? 0) > 0;
  const [rawActiveTab, handleSetActiveTab] = useFeedTab<FeedTab>(
    feedId,
    undefined,
    globalFirst ? 'global' : (user && !hasFollows ? 'all' : (user ? 'follows' : 'all')),
  );
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const { startSignup } = useOnboarding();

  // The Loved tab only exists when the user actually loves someone. Hidden
  // (and clamped back to Follows) when the Love List is empty or still loading.
  const hasLovedPeople = !!user && (lovedPubkeys?.length ?? 0) > 0;

  // Kind-specific pages only support Follows + Global. Saved feeds, hashtags,
  // and geotags are also hidden on kind-specific pages and for logged-out users.
  const isKindSpecificPage = !!kinds;
  const showSavedFeedTabs = user && !isKindSpecificPage && !tagFilters;

  // Kind-specific pages only support Follows + Global. Clamp any other
  // persisted tab (e.g. 'app', 'communities', 'all') back to the appropriate default.
  // Logged-out users must land on 'all' (public tab bar) since 'follows' requires a user.
  const activeTab: FeedTab = (() => {
    // Legacy 'ditto' tab was renamed to 'app'; migrate any persisted selection.
    if (rawActiveTab === 'ditto') return 'app';
    // The old home "Global" tab was replaced by the safer mixed "ALL" feed.
    if (!kinds && rawActiveTab === 'global') return 'all';
    if (!kinds && user && tabLayout.layout.hidden.includes(rawActiveTab)) {
      return visibleManagedTabIds[0] ?? 'follows';
    }
    // 'loved' is only valid on the home feed while the Love List is non-empty.
    if (rawActiveTab === 'loved' && (kinds || !hasLovedPeople)) {
      return user ? 'all' : 'global';
    }
    // Saved feeds, hashtags, and geotags are only available on the home feed
    // and only while the extra-tabs row is shown. Clamp a persisted saved-feed
    // id back to a visible tab when the tabs are hidden.
    const isSavedFeed = savedFeeds.some((f) => f.id === rawActiveTab);
    const isHashtag = rawActiveTab.startsWith('hashtag:');
    const isGeotag = rawActiveTab.startsWith('geotag:');
    if (!showSavedFeedTabs && (isSavedFeed || isHashtag || isGeotag)) {
      return globalFirst ? 'global' : (user ? 'all' : 'global');
    }
    if (!kinds) {
      // Home feed: no clamping for logged-in users. For guests, make sure the
      // persisted tab is actually visible in the public LandingHero tab bar.
      if (!user) {
        if (rawActiveTab === 'app' && !showAppFeed) return 'all';
        if (rawActiveTab === 'communities' && !showCommunityFeed) return 'all';
      }
      // Removed topic tabs (e.g. the old 'trending' topic) should fall back to a
      // valid tab instead of leaving the tab bar with nothing highlighted.
      if (
        !isSavedFeed &&
        !isHashtag &&
        !isGeotag &&
        rawActiveTab !== 'all' &&
        rawActiveTab !== 'follows' &&
        rawActiveTab !== 'loved' &&
        rawActiveTab !== 'global' &&
        rawActiveTab !== 'communities' &&
        rawActiveTab !== 'app' &&
        !isFeedTopicId(rawActiveTab)
      ) {
        return globalFirst ? 'global' : 'all';
      }
      return rawActiveTab;
    }
    if (rawActiveTab === 'global') return 'global';
    if (rawActiveTab === 'follows' && user) return 'follows';
    // `globalFirst` pages default to Global even when logged in.
    if (globalFirst) return 'global';
    return user ? 'all' : 'global';
  })();

  // Is the active tab a saved feed?
  const activeSavedFeed = useMemo(
    () => savedFeeds.find((f) => f.id === activeTab) ?? null,
    [savedFeeds, activeTab],
  );

  // Is the active tab a hashtag interest?
  const activeHashtag = activeTab.startsWith('hashtag:') ? activeTab.slice(8) : null;

  // Is the active tab a geotag interest?
  const activeGeotag = activeTab.startsWith('geotag:') ? activeTab.slice(7) : null;

  // Is the active tab a topic feed (e.g. Bitcoin, Nostr, Tech/AI)?
  const activeTopic = useMemo(() => getFeedTopic(activeTab), [activeTab]);
  const isTopicTab = !!activeTopic;

  // Discover active authors for the current topic. While discovery is still
  // loading we fall back to the static author list so the tab renders
  // immediately and upgrades once the dynamic list resolves.
  const { data: dynamicTopicAuthors } = useTopicAuthors(activeTopic ?? null);

  // When logged out and the 2140.wtf tab is active, show the "hot"
  // sorted curated feed instead of the noisy global feed. Guests can now switch
  // tabs, so only force the top feed while the 2140.wtf tab is selected.
  const useTopFeedForLoggedOut = !user && !kinds && activeTab === 'app';

  // When the 2140.wtf tab is active (logged in), show the same hot-sorted curated feed.
  // Disabled on kind-specific pages — the 2140.wtf tab is not shown there.
  const useAppTab = user && activeTab === 'app' && !kinds;

  // Standard feed query (used when logged in, or on kind-specific pages, or core tabs)
  const isCoreFeedTab =
    activeTab === 'all' || activeTab === 'follows' || activeTab === 'loved' || activeTab === 'global' || activeTab === 'communities' || activeTab === 'app' || isTopicTab;
  type UseFeedTab = 'all' | 'follows' | 'loved' | 'global' | 'communities';
  const feedTabForQuery: UseFeedTab =
    activeTab === 'all' || activeTab === 'follows' || activeTab === 'loved' || activeTab === 'global' || activeTab === 'communities'
      ? (activeTab as UseFeedTab)
      : 'global';
  const feedQueryOptions = useMemo(() => {
    if (kinds || tagFilters) return { kinds, tagFilters };
    return undefined;
  }, [kinds, tagFilters]);
  const feedQuery = useFeed(feedTabForQuery, feedQueryOptions);

  // Topic feeds: build a concrete NostrFilter from the active topic definition.
  // Supports author lists, tag filters, NIP-50 search, time windows, and kind
  // overrides (e.g. long-form reads). Discovery authors upgrade the static list
  // while they load.
  const topicFilter = useMemo<NostrFilter | null>(() => {
    if (!activeTopic) return null;

    const filter: NostrFilter = { kinds: activeTopic.kinds ?? defaultKinds };

    if (activeTopic.id === 'popular-follows' || activeTopic.id === 'follows-replies') {
      if (!user || !followData?.pubkeys.length) return null;
      filter.authors = [...followData.pubkeys, user.pubkey];
    } else if (dynamicTopicAuthors?.length || activeTopic.authors?.length) {
      const authors = dynamicTopicAuthors?.length ? dynamicTopicAuthors : (activeTopic.authors ?? []);
      if (authors.length > 0) filter.authors = authors;
    }

    // Curated/discovered authors already define the subject feed. Combining
    // `authors` and `#t` in one filter means AND, which hid perfectly relevant
    // posts whose authors did not hashtag them. Use tags only as the discovery
    // fallback while an author set is unavailable.
    if (!filter.authors && activeTopic.tags.length > 0) {
      filter['#t'] = activeTopic.tags.map((t) => t.toLowerCase());
    }
    if (activeTopic.search) {
      filter.search = activeTopic.search;
    }
    if (activeTopic.sinceHours) {
      filter.since = Math.floor(Date.now() / 1000) - activeTopic.sinceHours * 3600;
    }

    return filter;
  }, [activeTopic, dynamicTopicAuthors, followData?.pubkeys, user, defaultKinds]);

  const topicQuery = useTabFeed(
    topicFilter,
    activeTopic ? `topic-${activeTopic.id}` : '',
    isTopicTab,
  );

  // Curated 2140.wtf feed: posts from the official 2140.wtf account only.
  const topQuery = useCuratedAppFeed(useTopFeedForLoggedOut || !!useAppTab);

  // Unify the two query shapes behind a single interface
  const useAppQuery = useTopFeedForLoggedOut || useAppTab;
  const activeQuery = useAppQuery
    ? topQuery
    : isTopicTab
      ? topicQuery
      : feedQuery;
  const queryKey = useMemo(() => {
    if (useAppQuery) return ['app-curated-feed'];
    if (isTopicTab) return ['tab-feed', `topic-${activeTopic!.id}`];
    return ['feed', activeTab];
  }, [useAppQuery, isTopicTab, activeTopic, activeTab]);

  const handleRefresh = usePageRefresh(queryKey);

  // Live auto-refresh: detect new posts arriving on the active feed and surface
  // a "N new posts" pill, without re-sorting the feed under the user's scroll.
  // Only the core author/global tabs stream — the curated 2140.wtf tab, saved
  // feeds, and hashtag/geotag tabs render their own content below.
  const streamAuthors = useMemo<string[] | undefined>(() => {
    if (feedTabForQuery === 'follows') {
      const follows = excludeMuted(followData?.pubkeys ?? []);
      return user ? [...follows, user.pubkey] : follows;
    }
    if (feedTabForQuery === 'loved') {
      return excludeMuted(lovedPubkeys ?? []);
    }
    // global / communities: communities derive authors internally in useFeed;
    // skip streaming there to avoid a second localStorage read. Global has no authors.
    return undefined;
  }, [feedTabForQuery, followData?.pubkeys, lovedPubkeys, user, excludeMuted]);

  // Stream only for the core feed tabs, when not the curated 2140.wtf query or a topic tab.
  const streamEnabled =
    isCoreFeedTab &&
    !useAppQuery &&
    !isTopicTab &&
    (feedTabForQuery === 'follows' || feedTabForQuery === 'loved' || feedTabForQuery === 'global');

  const { newPostCount, reset: resetNewPosts } = useFeedStream({
    tab: feedTabForQuery,
    authors: streamAuthors,
    kinds,
    showReplies: feedSettings.followsFeedShowReplies,
    enabled: streamEnabled,
  });

  const handleShowNewPosts = () => {
    resetNewPosts();
    handleRefresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const {
    data: rawData,
    isPending,
    isLoading,
    isFetching,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = activeQuery;

  // Shared infinite-scroll wiring: auto-fetch page 2 once, observe the
  // sentinel, and stop both paths after a failed page fetch.
  const { scrollRef } = useInfiniteScroll({
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    pageCount: rawData?.pages?.length,
    isFetchNextPageError,
    isError,
  });

  // Flatten, deduplicate, and filter muted content.
  const derivedItems = useMemo(() => {
    if (!rawData?.pages) return [];
    const seen = new Set<string>();

    if (useAppQuery) {
      // The curated 2140.wtf feed is a single-author feed; content-type
      // diversity reordering would discard most posts because they share the
      // same type. Just deduplicate and keep the original newest-first order.
      return (rawData.pages as unknown as import('@nostrify/nostrify').NostrEvent[][])
        .flatMap((page) =>
          page
            .filter((event) => {
              if (seen.has(event.id)) return false;
              seen.add(event.id);
              if (shouldHideFeedEvent(event)) return false;
              if (muteItems.length > 0 && isEventMuted(event, muteItems)) return false;
              return true;
            })
            .map((event): FeedItem => ({ event, sortTimestamp: event.created_at })),
        );
    }

    return (rawData.pages as unknown as { items: FeedItem[] }[])
      .flatMap((page) => page.items)
      .filter((item) => {
        const key = feedItemKey(item);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        if (shouldHideFeedEvent(item.event)) return false;
        if (muteItems.length > 0 && isEventMuted(item.event, muteItems)) return false;
        return true;
      });
  }, [rawData?.pages, muteItems, useAppQuery]);

  // Cold-start seed: while the first relay page is in flight (or after a
  // relay miss returns nothing), render the IndexedDB-cached posts from the
  // previous session so a warm device shows the feed in <1s instead of
  // skeletons — and a bogus "No posts found" can't flash over a warm cache.
  const seededDerivedItems = useMemo(
    () => selectFeedItemsWithSeed(
      derivedItems,
      feedQuery.seedItems,
      !useAppQuery && !isTopicTab,
    ),
    [derivedItems, feedQuery.seedItems, isTopicTab, useAppQuery],
  );

  // Retain the last non-empty list so a key change / background refetch /
  // settled-empty relay miss never flashes the empty state over a feed the
  // user is actively reading. Retention resets when the viewed feed identity
  // (account or tab) changes.
  const feedItems = useStickyFeedItems(
    seededDerivedItems,
    `${user?.pubkey ?? ''}:${useAppQuery ? 'app' : activeTab}`,
  );

  // A relay pool can finish its first request before startup sync has connected
  // the useful relays. TanStack treats that zero-event response as success, so
  // its normal error retry never runs and the empty result can remain cached
  // until a hard refresh. Retry only settled-empty first pages, with a short
  // bounded backoff; populated feeds and intentionally empty follows lists are
  // never polled in the background.
  const emptyRetryKey = `${user?.pubkey ?? ''}:${useAppQuery ? 'app' : activeTab}`;
  const [emptyRetry, setEmptyRetry] = useState({ key: emptyRetryKey, attempt: 0 });
  const emptyRetryAttempt = emptyRetry.key === emptyRetryKey ? emptyRetry.attempt : 0;
  const shouldRetryEmpty =
    !(activeTab === 'follows' && followData?.pubkeys.length === 0) &&
    isOnline &&
    !!rawData &&
    feedItems.length === 0 &&
    !isFetching &&
    emptyRetryAttempt < 6;

  useEffect(() => {
    if (!shouldRetryEmpty) return;
    // Cold-start relay connects can take 10-30s on slow networks; the old
    // 3-attempt budget (~9s) exhausted before useful relays came up, leaving
    // a dead "No posts found" that only a manual refresh cured. Retry with a
    // longer backoff so the first paint of the feed lands content on its own.
    const delays = [750, 1_500, 3_000, 6_000, 10_000, 15_000];
    const timer = window.setTimeout(() => {
      setEmptyRetry({ key: emptyRetryKey, attempt: emptyRetryAttempt + 1 });
      void refetch();
    }, delays[emptyRetryAttempt]);
    return () => window.clearTimeout(timer);
  }, [shouldRetryEmpty, emptyRetryKey, emptyRetryAttempt, refetch]);

  // Show the skeleton only while the very first fetch is in flight. Once a
  // settled-empty result exists, render the empty state even while the
  // cold-start retries are still running in the background — a live
  // "couldn't find posts / retrying" state instead of an unbounded skeleton
  // (which read as a dead page and outlasted the old 3-attempt budget).
  const showSkeleton =
    isPending ||
    (isLoading && !rawData);



  // Apply optional client-side keyword search and poll-type filter.
  const visibleItems = useMemo(() => {
    let items = feedItems;
    if (pollFilter && pollFilter !== 'all') {
      items = items.filter((item) => {
        const kind = item.event.kind;
        if (pollFilter === 'zap') return kind === 6969;
        if (pollFilter === 'regular') return kind === 1068;
        return true;
      });
    }
    if (!searchQuery?.trim()) return items;
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const event = item.event;
      if (event.content?.toLowerCase().includes(q)) return true;
      for (const tag of event.tags) {
        const tagName = tag[0];
        if ((tagName === 'option' || tagName === 'poll_option') && tag[2]?.toLowerCase().includes(q)) {
          return true;
        }
      }
      return false;
    });
  }, [feedItems, searchQuery, pollFilter]);

  // Web-of-Trust filter (home feed only): when enabled, authors below the
  // rank threshold — and unknown authors, who count as rank 0 — are removed.
  // Ranks come from NIP-85 assertions; while they load, the list stays
  // unfiltered so the feed never flashes empty.
  //
  // The Follows and Loved tabs are exempt: their authors are the people the
  // viewer explicitly chose, so a missing rank must never hide them (and
  // filtering a list of follows by "do I trust my follows" is circular).
  const wotFilter = useWotFilterSetting();
  const wotTabExempt = activeTab === 'follows' || activeTab === 'loved';
  const wotActive =
    !!user &&
    !kinds &&
    wotFilter.enabled &&
    !wotTabExempt;
  // Keep the WoT score control visible whenever the filter is on (including
  // on the Follows/Loved tabs, which are exempt), so it is discoverable and
  // adjustable on mobile instead of hiding behind a tab-bar button.
  const wotBarVisible = !!user && !kinds && wotFilter.enabled;
  const wotExemptNotice = wotTabExempt
    ? (activeTab === 'follows' ? 'Follows are never filtered' : 'Loved is never filtered')
    : undefined;
  const wotAuthors = useMemo(
    () => (wotActive ? visibleItems.map((item) => item.event.pubkey) : []),
    [wotActive, visibleItems],
  );
  const {
    ranks: wotRanks,
    isLoading: wotLoading,
    isError: wotError,
    refetch: wotRefetch,
    scoredCount: wotScored,
    totalCount: wotTotal,
  } = useWotRanks(wotAuthors, wotActive);
  // People you follow — and you — always pass: their rank may simply be
  // missing, and the settings copy promises follows are never filtered.
  const wotExempt = useMemo(
    () => new Set([...(user ? [user.pubkey] : []), ...(followData?.pubkeys ?? [])]),
    [followData?.pubkeys, user],
  );
  const wotFilteredItems = useMemo(() => {
    if (!wotActive || wotFilter.threshold <= 0 || !wotRanks) return visibleItems;
    // An empty score set means the assertions relays gave us nothing: fail
    // open rather than hiding the whole feed.
    if (wotRanks.size === 0) return visibleItems;
    return visibleItems.filter(
      (item) =>
        wotExempt.has(item.event.pubkey) ||
        (wotRanks.get(item.event.pubkey) ?? 0) >= wotFilter.threshold,
    );
  }, [wotActive, wotExempt, wotFilter.threshold, wotRanks, visibleItems]);
  const wotHiddenCount = visibleItems.length - wotFilteredItems.length;

  // A page reports `relayReachable: false` when its read hit the deadline
  // before any relay answered. If every loaded page of the active feed is
  // unreachable, an empty list is a connection failure — "No posts found"
  // would be a claim we cannot support. One reachable page, or any partial /
  // seeded item, keeps the genuine empty state (partial data is preserved by
  // the item-list branch above).
  const relayUnreachable = useMemo(() => {
    if (useAppQuery) return false;
    const pages = rawData?.pages as { relayReachable?: boolean }[] | undefined;
    if (!pages || pages.length === 0) return false;
    return pages.every((page) => page.relayReachable === false);
  }, [rawData?.pages, useAppQuery]);

  // Distinguish the empty-state cases so the message + CTAs match the cause:
  //   - Follows tab with zero follows → "follow some people" (no retry).
  //   - Unreachable relays → "couldn't reach any relay" + retry (never a false
  //     "nothing here" claim).
  //   - Otherwise (follows-but-empty, global miss, or query error) → "couldn't
  //     find posts" with a Try again button, plus an offline hint when the
  //     device reports it's offline.
  const followsEmpty = activeTab === 'follows' && followData?.pubkeys.length === 0;
  const emptyProps = (() => {
    const isFollows = activeTab === 'follows';
    const isLoved = activeTab === 'loved';

    // A read that never reached a relay must not read as an empty feed, and it
    // outranks caller-provided "No X yet" copy for the same reason.
    if (relayUnreachable) {
      return {
        message: isFollows
          ? "Couldn't reach any relay, so posts from people you follow didn't load. This may not mean there are none."
          : isLoved
            ? "Couldn't reach any relay, so posts from the people you love didn't load. This may not mean there are none."
            : "Couldn't reach any relay, so the feed didn't load. This may not mean there are no posts.",
        onRetry: handleRefresh,
        isRetrying: isFetching,
        isOffline: !isOnline,
        onSwitchToGlobal: isFollows ? () => handleSetActiveTab('all') : undefined,
      };
    }

    // Caller-provided message (kind-specific pages) wins; keep it verbatim but
    // still offer a retry so a transient miss is recoverable.
    if (emptyMessage) {
      return {
        message: emptyMessage,
        onRetry: handleRefresh,
        isRetrying: isFetching,
        isOffline: !isOnline,
      };
    }

    if (followsEmpty) {
      return {
        message: 'Your feed is empty. Follow some people to see their posts here.',
        showDiscover: true,
        onSwitchToGlobal: () => handleSetActiveTab('all'),
      };
    }

    const baseMessage = !isOnline
      ? isFollows
        ? "We couldn't load posts from people you follow."
        : isLoved
          ? "We couldn't load posts from the people you love."
          : "We couldn't load the feed."
      : isError
        ? isFollows
          ? "Something went wrong loading posts from people you follow."
          : isLoved
            ? 'Something went wrong loading posts from the people you love.'
            : 'Something went wrong loading the feed.'
        : isFollows
          ? "We couldn't find any recent posts from people you follow."
          : isLoved
            ? "No recent posts from the people you love. Add more people from their profile's ⋯ menu."
            : activeTopic
              ? `No posts found in ${activeTopic.label}. Check your relay connections or come back soon.`
              : 'No posts found. Check your relay connections or come back soon.';

    return {
      message: baseMessage,
      onRetry: handleRefresh,
      isRetrying: isFetching,
      isOffline: !isOnline,
      onSwitchToGlobal: isFollows ? () => handleSetActiveTab('all') : undefined,
    };
  })();

  return (
    <main className="flex-1 min-w-0 min-h-dvh">
      {/* Upcoming-event notice — home feed only, for guests and logged-in users alike. */}
      {!kinds && feedId === 'home' && <HomeEventNotice />}

      {/* CTA (logged out, main feed only) */}
      {!user && !kinds && (
        <LandingHero
          onLoginClick={() => setLoginDialogOpen(true)}
          onSignupClick={startSignup}
          activeTab={activeTab}
          onTabChange={handleSetActiveTab}
        />
      )}

      {!hideCompose && <ComposeBox compact hideBorder />}

      {header}

      {/* Tabs — shown for logged-in users. Guests switch feeds via the tab bar
          rendered inside LandingHero. */}
      {user && !kinds && (
        <SubHeaderBar>
          <FeedTabManager
            tabs={managedTabDefinitions}
            layout={tabLayout.layout}
            onToggle={tabLayout.toggle}
            onMove={tabLayout.move}
            onReset={tabLayout.reset}
          />
          {visibleManagedTabIds.map((id) => {
            const topic = getFeedTopic(id);
            const tab = id === 'follows' ? (
              <TabButton key={id} label="Follows" active={activeTab === id} onClick={() => handleSetActiveTab(id)} />
            ) : id === 'app' ? (
              <TabButton key={id} label={config.appName} active={activeTab === id} onClick={() => handleSetActiveTab(id)} brand />
            ) : id === 'all' ? (
              <TabButton key={id} label="ALL" active={activeTab === id} onClick={() => handleSetActiveTab(id)} />
            ) : topic ? (
              <TabButton key={id} label={topic.label} active={activeTab === id} onClick={() => handleSetActiveTab(id)}>
                <span className="flex items-center justify-center gap-1">
                  {topic.iconSrc ? <img src={topic.iconSrc} alt="" className="size-3.5 object-contain rounded-sm" /> : <span>{topic.icon}</span>}
                  {topic.label}
                </span>
              </TabButton>
            ) : null;

            const insertControls = id === feedControlsAnchorId;
            if (!insertControls) return tab;
            return (
              <div key={`${id}-and-controls`} className="contents">
                {tab}
                <button
                  type="button"
                  onClick={() => wotFilter.setEnabled(!wotFilter.enabled)}
                  aria-pressed={wotFilter.enabled}
                  title="Web of Trust filter"
                  className={cn(
                    'flex items-center justify-center gap-1 px-2 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap',
                    wotFilter.enabled ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Shield className={cn('size-3.5', wotFilter.enabled && 'fill-primary/20')} />
                  WoT
                </button>
                <CurateFeedDropdown activeTab={activeTab} onSelect={handleSetActiveTab} />
              </div>
            );
          })}
          {!isKindSpecificPage && user && hasLovedPeople && (
            <TabButton label="Loved" active={activeTab === 'loved'} onClick={() => handleSetActiveTab('loved')}>
              <span className="flex items-center justify-center gap-1">
                <Heart className={cn('size-3.5', activeTab === 'loved' && 'fill-red-500 text-red-500')} />
                Loved
              </span>
            </TabButton>
          )}
          {!isKindSpecificPage && showCommunityFeed && (
            <TabButton label={communityLabel} active={activeTab === 'communities'} onClick={() => handleSetActiveTab('communities')} />
          )}
          {showSavedFeedTabs && savedFeeds.map((feed) => (
            <TabButton
              key={feed.id}
              label={feed.label}
              active={activeTab === feed.id}
              onClick={() => handleSetActiveTab(feed.id)}
            />
          ))}
          {showSavedFeedTabs && hashtags.map((tag) => (
            <TabButton
              key={`hashtag:${tag}`}
              label={`#${tag}`}
              active={activeTab === `hashtag:${tag}`}
              onClick={() => handleSetActiveTab(`hashtag:${tag}`)}
            />
          ))}
          {showSavedFeedTabs && geotags.map((tag) => (
            <TabButton
              key={`geotag:${tag}`}
              label={tag}
              active={activeTab === `geotag:${tag}`}
              onClick={() => handleSetActiveTab(`geotag:${tag}`)}
            >
              <span className="flex items-center justify-center gap-1">
                <MapPin className="size-3.5" />
                {tag}
              </span>
            </TabButton>
          ))}
        </SubHeaderBar>
      )}

      {/* Feed content — saved feed tab gets its own stream */}
      {user && <div style={{ height: ARC_OVERHANG_PX }} />}
      {wotBarVisible && (
        <WotFilterBar
          threshold={wotFilter.threshold}
          onThresholdChange={wotFilter.setThreshold}
          onDisable={() => wotFilter.setEnabled(false)}
          hiddenCount={wotHiddenCount}
          scoredCount={wotScored}
          totalCount={wotTotal}
          isLoading={wotActive && wotLoading}
          isError={wotActive && wotError}
          onRetry={() => wotRefetch()}
          exemptNotice={wotExemptNotice}
        />
      )}
      {activeHashtag ? (
        <HashtagFeedContent tag={activeHashtag} />
      ) : activeGeotag ? (
        <GeotagFeedContent tag={activeGeotag} />
      ) : activeSavedFeed ? (
        <SavedFeedContent feed={activeSavedFeed} />
      ) : (
        <PullToRefresh onRefresh={handleRefresh}>
          {/* New posts pill — live auto-refresh. Never re-sorts the feed:
              tapping it refreshes and scrolls to top. */}
          <NewPostsPill count={newPostCount} onClick={handleShowNewPosts} />
          {/* Visual rail for logged-out visitors — Instagram-style first impression. */}
          {!user && !kinds && <GuestMediaRail />}
          {wotFilteredItems.length > 0 ? (
            grid ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4">
                {wotFilteredItems.map((item: FeedItem) => (
                  <NoteCard
                    key={feedItemKey(item)}
                    event={item.event}
                    repostedBy={item.repostedBy}
                    repostEvent={item.repostEvent}
                    reactedBy={item.reactedBy}
                    zappedBy={item.zappedBy}
                    profileZapRecipient={item.profileZapRecipient}
                    className="feed-card border rounded-lg"
                  />
                ))}
              </div>
            ) : (
              <div>
                {wotFilteredItems.map((item: FeedItem) => (
                  <NoteCard
                    key={feedItemKey(item)}
                    event={item.event}
                    repostedBy={item.repostedBy}
                    repostEvent={item.repostEvent}
                    reactedBy={item.reactedBy}
                    zappedBy={item.zappedBy}
                    profileZapRecipient={item.profileZapRecipient}
                    className="feed-card"
                  />
                ))}
              </div>
            )
          ) : wotActive && visibleItems.length > 0 && wotFilteredItems.length === 0 ? (
            <FeedEmptyState
              message={`Every post on this page is below WoT score ${wotFilter.threshold}. Lower the slider to see more.`}
            />
          ) : showSkeleton ? (
            grid ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <NoteCardSkeleton key={i} />
                ))}
              </div>
            ) : (
              <div className="divide-y divide-border">
                {Array.from({ length: 5 }).map((_, i) => (
                  <NoteCardSkeleton key={i} />
                ))}
              </div>
            )
          ) : (
            <FeedEmptyState {...emptyProps} />
          )}

          {/* Infinite-scroll sentinel. Lives OUTSIDE the item-list branch so
              pagination keeps running even when the current page's items are
              all hidden (WoT filter, mute list) — otherwise the feed would
              stall on an empty-looking page while older content exists. */}
          {hasNextPage && !showSkeleton && (
            <div ref={scrollRef} className={cn("col-span-full py-4", showLoadMoreButton && "flex justify-center")}>
              {showLoadMoreButton ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fetchNextPage()}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage ? (
                    <>
                      <Loader2 className="size-4 animate-spin mr-1.5" />
                      Loading…
                    </>
                  ) : (
                    'Load more'
                  )}
                </Button>
              ) : (
                isFetchingNextPage && (
                  <div className="flex justify-center">
                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  </div>
                )
              )}
            </div>
          )}
          {!hasNextPage && !isPending && wotFilteredItems.length > 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">
              You're all caught up — pull down to refresh
            </p>
          )}
        </PullToRefresh>
      )}

      {/* Login/Signup dialogs (only needed on main feed) */}
      {!kinds && (
        <LoginDialog
          isOpen={loginDialogOpen}
          onClose={() => setLoginDialogOpen(false)}
          onLogin={() => setLoginDialogOpen(false)}
          onSignupClick={startSignup}
        />
      )}
    </main>
  );
}

/** Renders a saved search feed using useTabFeed (TanStack Query cached, infinite scroll). */
export function SavedFeedContent({ feed }: { feed: SavedFeed }) {
  const { ref: scrollRef, inView } = useInView({ threshold: 0, rootMargin: '400px' });
  const { user } = useCurrentUser();
  const { muteItems } = useMuteList();

  // Resolve variable placeholders ($follows etc.) the same way profile tabs do
  const { filter: resolvedFilter, isLoading: isResolving } = useResolveTabFilter(
    feed.filter,
    feed.vars ?? [],
    user?.pubkey ?? '',
  );

  // Augment the resolved filter with protocol:nostr (NIP-50 2140.wtf extension)
  // to match the behavior of the core feeds and ensure latest native Nostr
  // posts are returned.
  const augmentedFilter = useMemo(() => {
    if (!resolvedFilter) return null;
    const existing = resolvedFilter.search ?? '';
    const search = existing.includes('protocol:nostr')
      ? existing
      : existing
        ? `${existing} protocol:nostr`
        : 'protocol:nostr';
    return { ...resolvedFilter, search };
  }, [resolvedFilter]);

  const {
    data: rawData,
    isLoading: isFeedLoading,
    isError: feedError,
    refetch: refetchTabFeed,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useTabFeed(augmentedFilter, `saved-${feed.id}`, !isResolving);

  const isLoading = isResolving || isFeedLoading;

  // Prefix key -- usePageRefresh does prefix matching, so this invalidates
  // the full ['tab-feed', tabKey, kindsKey, authorsKey, searchKey] used by useTabFeed.
  const queryKey = useMemo(
    () => ['tab-feed', `saved-${feed.id}`],
    [feed.id],
  );
  const handleRefresh = usePageRefresh(queryKey);

  // Infinite scroll: fetch next page when sentinel is in view
  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Flatten pages, deduplicate, and filter muted content
  const derivedItems = useMemo(() => {
    if (!rawData?.pages) return [];
    const seen = new Set<string>();
    return rawData.pages
      .flatMap((page) => page.items)
      .filter((item) => {
        const key = feedItemKey(item);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        if (shouldHideFeedEvent(item.event)) return false;
        if (muteItems.length > 0 && isEventMuted(item.event, muteItems)) return false;
        return true;
      });
  }, [rawData?.pages, muteItems]);

  // Retain the last non-empty list so a key change / refetch never flashes the
  // empty state over content the user is reading. Resets when the saved feed
  // (or account) changes — this component is reused across saved feed tabs.
  const feedItems = useStickyFeedItems(derivedItems, `${user?.pubkey ?? ''}:${feed.id}`);

  // A page reports `relayReachable: false` when its read hit the deadline
  // before any relay answered. With zero items and no reachable page, an empty
  // list is a connection failure — "No posts found" would be a claim we cannot
  // support. One reachable page keeps the genuine empty state.
  const relayUnreachable = useMemo(() => {
    const pages = rawData?.pages;
    if (!pages || pages.length === 0) return false;
    return pages.every((page) => page.relayReachable === false);
  }, [rawData?.pages]);

  if (isLoading && feedItems.length === 0) {
    return (
      <div className="divide-y divide-border">
        {Array.from({ length: 5 }).map((_, i) => (
          <NoteCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (feedItems.length === 0) {
    if (feedError) {
      return (
        <PullToRefresh onRefresh={handleRefresh}>
          <FailedReadState
            message={`Couldn't load posts for "${feed.label}".`}
            onRetry={() => { void refetchTabFeed(); }}
          />
        </PullToRefresh>
      );
    }
    if (relayUnreachable) {
      return (
        <PullToRefresh onRefresh={handleRefresh}>
          <FailedReadState
            message={`Couldn't reach any relay, so posts for "${feed.label}" didn't load. This may not mean there are none.`}
            onRetry={() => { void refetchTabFeed(); }}
          />
        </PullToRefresh>
      );
    }
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState message={`No posts found for "${feed.label}". Try adjusting your relay connections or check back later.`} />
      </PullToRefresh>
    );
  }

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div>
        {feedItems.map((item) => (
          <NoteCard
            key={feedItemKey(item)}
            event={item.event}
            repostedBy={item.repostedBy}
            repostEvent={item.repostEvent}
            reactedBy={item.reactedBy}
            zappedBy={item.zappedBy}
            profileZapRecipient={item.profileZapRecipient}
          />
        ))}
        {hasNextPage && (
          <div ref={scrollRef} className="py-4">
            {isFetchingNextPage && (
              <div className="flex justify-center">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            )}
          </div>
        )}
        {!hasNextPage && <div ref={scrollRef} className="py-2" />}
      </div>
    </PullToRefresh>
  );
}

/** Deadline for a hashtag/geotag tab read; the pool resolves partial/empty on timeout. */
const TAG_FEED_TIMEOUT_MS = 4000;

/** Renders a feed of posts tagged with a specific hashtag. Exported for tests. */
export function HashtagFeedContent({ tag }: { tag: string }) {
  const { nostr } = useNostr();
  const { muteItems } = useMuteList();
  const { feedSettings } = useFeedSettings();
  const isOnline = useIsOnline();
  const kinds = getEnabledFeedKinds(feedSettings).filter((k) => !isRepostKind(k));
  const kindsKey = [...kinds].sort().join(',');

  const queryKey = useMemo(() => ['hashtag-feed', tag, kindsKey], [tag, kindsKey]);
  const handleRefresh = usePageRefresh(queryKey);

  const { data: read, isLoading, isError, isFetching, refetch } = useQuery<RelayReadResult<NostrEvent>>({
    queryKey,
    queryFn: async ({ signal }) => {
      const appRelays = nostr.group(APP_SEARCH_RELAYS);
      return queryWithReachability(
        (readSignal) =>
          appRelays.query(
            [{ kinds, '#t': [tag.toLowerCase()], limit: 40 }],
            { signal: readSignal },
          ),
        signal,
        TAG_FEED_TIMEOUT_MS,
      );
    },
  });
  const events = read?.data;
  const relayUnreachable = read?.relayReachable === false;

  const derivedEvents = useMemo((): NostrEvent[] => {
    if (!events) return [];
    if (muteItems.length === 0) return events;
    return events.filter((e) => !isEventMuted(e, muteItems));
  }, [events, muteItems]);

  // Retain the last non-empty list across key changes / refetches; resets when
  // the viewed hashtag changes (this component is reused across hashtag tabs).
  const filteredEvents = useStickyFeedItems(derivedEvents, tag);

  if (isLoading && filteredEvents.length === 0) {
    return (
      <div className="divide-y divide-border">
        {Array.from({ length: 5 }).map((_, i) => (
          <NoteCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (isError && filteredEvents.length === 0) {
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState
          message={
            isOnline
              ? `Something went wrong loading posts with #${tag}.`
              : `We couldn't load posts with #${tag}.`
          }
          onRetry={() => refetch()}
          isRetrying={isFetching}
          isOffline={!isOnline}
        />
      </PullToRefresh>
    );
  }

  if (relayUnreachable && filteredEvents.length === 0) {
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState
          message="Couldn't reach any relay, so posts didn't load."
          onRetry={() => refetch()}
          isRetrying={isFetching}
          isOffline={!isOnline}
        />
      </PullToRefresh>
    );
  }

  if (filteredEvents.length === 0) {
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState message={`No posts found with #${tag}.`} />
      </PullToRefresh>
    );
  }

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div>
        {filteredEvents.map((event) => (
          <NoteCard key={event.id} event={event} />
        ))}
      </div>
    </PullToRefresh>
  );
}

/** Renders a feed of posts tagged with a specific geohash. Exported for tests. */
export function GeotagFeedContent({ tag }: { tag: string }) {
  const { nostr } = useNostr();
  const { muteItems } = useMuteList();
  const { feedSettings } = useFeedSettings();
  const isOnline = useIsOnline();
  const kinds = getEnabledFeedKinds(feedSettings).filter((k) => !isRepostKind(k));
  const kindsKey = [...kinds].sort().join(',');

  const queryKey = useMemo(() => ['geotag-feed', tag, kindsKey], [tag, kindsKey]);
  const handleRefresh = usePageRefresh(queryKey);

  const { data: read, isLoading, isError, isFetching, refetch } = useQuery<RelayReadResult<NostrEvent>>({
    queryKey,
    queryFn: async ({ signal }) => {
      const appRelays = nostr.group(APP_SEARCH_RELAYS);
      const filter = { kinds, limit: 40 } as Record<string, unknown>;
      filter['#g'] = [tag];
      return queryWithReachability(
        (readSignal) =>
          appRelays.query(
            [filter as Parameters<typeof appRelays.query>[0][number]],
            { signal: readSignal },
          ),
        signal,
        TAG_FEED_TIMEOUT_MS,
      );
    },
  });
  const events = read?.data;
  const relayUnreachable = read?.relayReachable === false;

  const derivedEvents = useMemo((): NostrEvent[] => {
    if (!events) return [];
    if (muteItems.length === 0) return events;
    return events.filter((e) => !isEventMuted(e, muteItems));
  }, [events, muteItems]);

  // Retain the last non-empty list across key changes / refetches; resets when
  // the viewed geotag changes (this component is reused across geotag tabs).
  const filteredEvents = useStickyFeedItems(derivedEvents, tag);

  if (isLoading && filteredEvents.length === 0) {
    return (
      <div className="divide-y divide-border">
        {Array.from({ length: 5 }).map((_, i) => (
          <NoteCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (isError && filteredEvents.length === 0) {
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState
          message={
            isOnline
              ? `Something went wrong loading posts near ${tag}.`
              : `We couldn't load posts near ${tag}.`
          }
          onRetry={() => refetch()}
          isRetrying={isFetching}
          isOffline={!isOnline}
        />
      </PullToRefresh>
    );
  }

  if (relayUnreachable && filteredEvents.length === 0) {
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState
          message="Couldn't reach any relay, so posts didn't load."
          onRetry={() => refetch()}
          isRetrying={isFetching}
          isOffline={!isOnline}
        />
      </PullToRefresh>
    );
  }

  if (filteredEvents.length === 0) {
    return (
      <PullToRefresh onRefresh={handleRefresh}>
        <FeedEmptyState message={`No posts found near ${tag}.`} />
      </PullToRefresh>
    );
  }

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div>
        {filteredEvents.map((event) => (
          <NoteCard key={event.id} event={event} />
        ))}
      </div>
    </PullToRefresh>
  );
}

/**
 * Horizontal rail of recent photos/videos shown to logged-out visitors.
 * Gives guests an instant visual, Instagram-style first impression instead
 * of a wall of text notes. Tapping a tile opens the full post.
 */
function GuestMediaRail() {
  const { user } = useCurrentUser();
  const { data, isLoading } = useInfiniteHotFeed([20, 21, 22], !user, 12);

  const items = useMemo(() => {
    if (!data?.pages) return [];
    const seen = new Set<string>();
    const out: { event: NostrEvent; url: string; isVideo: boolean }[] = [];
    for (const page of data.pages) {
      for (const event of page.events) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        const media = eventToMediaItem(event);
        if (!media || (media.type !== 'image' && media.type !== 'video')) continue;
        out.push({ event, url: media.url, isVideo: media.type === 'video' });
        if (out.length >= 12) break;
      }
      if (out.length >= 12) break;
    }
    return out;
  }, [data?.pages]);

  if (isLoading && items.length === 0) {
    return (
      <div className="flex gap-2 overflow-hidden px-4 py-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-32 w-32 shrink-0 rounded-xl" />
        ))}
      </div>
    );
  }

  if (items.length === 0) return null;

  return (
    <div className="px-4 pt-3 pb-3">
      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
        Fresh from the feed
      </p>
      <div className="flex gap-2 overflow-x-auto scrollbar-none">
        {items.map(({ event, url, isVideo }) => {
          const nevent = tryNeventEncode({ id: event.id, author: event.pubkey, kind: event.kind });
          return (
            <Link
              key={event.id}
              to={nevent ? `/${nevent}` : '#'}
              className="group shrink-0"
              aria-label="Open post"
            >
              <div className="relative size-32 sm:size-36 rounded-xl overflow-hidden border border-border bg-muted/60">
                {isVideo ? (
                  <video
                    src={url}
                    muted
                    playsInline
                    preload="metadata"
                    className="size-full object-cover"
                  />
                ) : (
                  <SafeImage
                    src={url}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                )}
                {isVideo && (
                  <span className="absolute bottom-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-background/80">
                    <Play className="size-3.5" />
                  </span>
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function NoteCardSkeleton() {
  return (
    <div className="px-4 py-3 border-b border-border">
      <div className="flex items-center gap-3">
        <Skeleton className="size-11 rounded-full shrink-0" />
        <div className="min-w-0 space-y-1.5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-3 w-36" />
        </div>
      </div>
      <div className="mt-2 space-y-1.5">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
      </div>
      <div className="flex items-center gap-6 mt-3 -ml-2">
        <Skeleton className="h-4 w-8" />
        <Skeleton className="h-4 w-8" />
        <Skeleton className="h-4 w-8" />
        <Skeleton className="h-4 w-8" />
      </div>
    </div>
  );
}
