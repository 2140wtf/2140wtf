import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import { Feed } from './Feed';
import type { FeedItem } from '@/lib/feedUtils';

const NOTE: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'partial relay data',
  tags: [],
  sig: 'f'.repeat(128),
};

interface FeedPageMock {
  items: FeedItem[];
  oldestQueryTimestamp: number;
  rawCount: number;
  relayReachable: boolean;
}

const state = vi.hoisted(() => ({
  pages: [] as unknown[],
}));

function feedPage(items: FeedItem[], relayReachable: boolean): FeedPageMock {
  return {
    items,
    oldestQueryTimestamp: 1_700_000_000,
    rawCount: items.length,
    relayReachable,
  };
}

vi.mock('@/hooks/useFeed', () => ({
  useFeed: () => ({
    data: { pages: state.pages },
    isPending: false,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    seedItems: [],
  }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useLoveList', () => ({
  useLoveList: () => ({ lovedPubkeys: [] }),
}));

vi.mock('@/hooks/useSavedFeeds', () => ({
  useSavedFeeds: () => ({ savedFeeds: [] }),
}));

vi.mock('@/hooks/useInterests', () => ({
  useInterests: () => ({ hashtags: [] }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
}));

vi.mock('@/hooks/useMutedAuthorFilter', () => ({
  useMutedAuthorFilter: () => ({ excludeMuted: (pubkeys: string[]) => pubkeys, mutedKey: '' }),
}));

vi.mock('@/hooks/useIsOnline', () => ({
  useIsOnline: () => true,
}));

vi.mock('@/hooks/useFeedSettings', () => ({
  useFeedSettings: () => ({ feedSettings: { followsFeedShowReplies: true } }),
}));

vi.mock('@/hooks/useFeedTab', () => ({
  useFeedTab: () => ['global', vi.fn()],
}));

vi.mock('@/hooks/useOnboarding', () => ({
  useOnboarding: () => ({ startSignup: vi.fn() }),
}));

vi.mock('@/hooks/useFeedStream', () => ({
  useFeedStream: () => ({ newPostCount: 0, reset: vi.fn() }),
}));

vi.mock('@/hooks/useTopicAuthors', () => ({
  useTopicAuthors: () => ({ data: [] }),
}));

vi.mock('@/hooks/useWotRanks', () => ({
  useWotRanks: () => ({
    ranks: new Map(),
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    scoredCount: 0,
    totalCount: 0,
  }),
}));

vi.mock('@/hooks/useWotFilterSetting', () => ({
  useWotFilterSetting: () => ({
    enabled: false,
    threshold: 0,
    replies: true,
    setEnabled: vi.fn(),
    setThreshold: vi.fn(),
    setReplies: vi.fn(),
  }),
}));

// Curated/topic queries are not part of this test; keep them inert.
vi.mock('@/hooks/useCuratedAppFeed', () => ({
  useCuratedAppFeed: () => ({
    data: undefined,
    isPending: false,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
  }),
}));

vi.mock('@/hooks/useProfileFeed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useProfileFeed')>();
  return {
    ...actual,
    useTabFeed: () => ({
      data: undefined,
      isPending: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
    }),
  };
});

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: NostrEvent }) => (
    <div data-testid="note-card">{event.content}</div>
  ),
}));

function renderFeed() {
  return render(
    <TestApp>
      <Feed kinds={[1]} hideCompose />
    </TestApp>,
  );
}

beforeEach(() => {
  state.pages = [];
});

describe('Feed — unreachable relay reads are not reported as an empty feed', () => {
  it('shows the retry state instead of "No posts found" when every page timed out', async () => {
    state.pages = [feedPage([], false)];

    renderFeed();

    expect(
      await screen.findByText(/Couldn't reach any relay, so the feed didn't load/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText(/No posts found/)).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    state.pages = [feedPage([], true)];

    renderFeed();

    expect(
      await screen.findByText('No posts found. Check your relay connections or come back soon.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('renders partial data even when a page timed out', async () => {
    state.pages = [feedPage([{ event: NOTE, sortTimestamp: NOTE.created_at }], false)];

    renderFeed();

    expect(await screen.findByTestId('note-card')).toHaveTextContent('partial relay data');
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No posts found/)).not.toBeInTheDocument();
  });

  it('keeps the empty state when any page was reachable', async () => {
    state.pages = [feedPage([], false), feedPage([], true)];

    renderFeed();

    expect(
      await screen.findByText('No posts found. Check your relay connections or come back soon.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});
