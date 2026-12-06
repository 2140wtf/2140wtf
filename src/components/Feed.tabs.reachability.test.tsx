/**
 * Saved-feed, hashtag and geotag tabs must distinguish an unreachable relay
 * read from a genuinely empty one. A timed-out read resolves empty (the pool
 * swallows the failure), so the component itself has to check reachability
 * before claiming "No posts found".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import type { SavedFeed } from '@/contexts/AppContext';
import type { FeedItem } from '@/lib/feedUtils';
import { GeotagFeedContent, HashtagFeedContent, SavedFeedContent } from './Feed';

const NOTE: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'partial relay data',
  tags: [],
  sig: 'f'.repeat(128),
};

const NOTE_ITEM: FeedItem = { event: NOTE, sortTimestamp: NOTE.created_at };

const state = vi.hoisted(() => ({
  tabPages: [] as unknown[],
  events: [] as NostrEvent[],
  relayReachable: true,
}));

const mocks = vi.hoisted(() => ({
  query: vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>(),
}));

vi.mock('@/lib/relayQuery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/relayQuery')>();
  return {
    ...actual,
    queryWithReachability: async (run: (signal: AbortSignal) => Promise<NostrEvent[]>) => {
      const data = await run(new AbortController().signal);
      return { data, relayReachable: state.relayReachable };
    },
  };
});

vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () => ({
      nostr: {
        query: mocks.query,
        group: () => ({ query: mocks.query }),
      },
    }),
  };
});

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useResolveTabFilter', () => ({
  useResolveTabFilter: () => ({ filter: { kinds: [1] }, isLoading: false }),
}));

vi.mock('@/hooks/useProfileFeed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useProfileFeed')>();
  return {
    ...actual,
    useTabFeed: () => ({
      data: { pages: state.tabPages },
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

function tabPage(items: FeedItem[], relayReachable: boolean) {
  return {
    items,
    oldestQueryTimestamp: 1_700_000_000,
    rawCount: items.length,
    fetchLimit: 15,
    relayReachable,
  };
}

const FEED: SavedFeed = { id: 'saved', label: 'Saved', filter: { kinds: [1] }, vars: [], createdAt: 0 };

function renderSavedFeed() {
  return render(
    <TestApp>
      <SavedFeedContent feed={FEED} />
    </TestApp>,
  );
}

function renderHashtag() {
  return render(
    <TestApp>
      <HashtagFeedContent tag="bitcoin" />
    </TestApp>,
  );
}

function renderGeotag() {
  return render(
    <TestApp>
      <GeotagFeedContent tag="9q8yyk8yt" />
    </TestApp>,
  );
}

beforeEach(() => {
  state.tabPages = [];
  state.events = [];
  state.relayReachable = true;
  mocks.query.mockReset();
  mocks.query.mockImplementation(() => Promise.resolve(state.events));
});

describe('SavedFeedContent — unreachable relay reads are not reported as empty', () => {
  it('shows the retry state instead of "No posts found" when the read timed out', async () => {
    state.tabPages = [tabPage([], false)];

    renderSavedFeed();

    expect(
      await screen.findByText(/Couldn't reach any relay, so posts for "Saved" didn't load/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText(/No posts found for "Saved"/)).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    state.tabPages = [tabPage([], true)];

    renderSavedFeed();

    expect(await screen.findByText(/No posts found for "Saved"/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('renders partial data even when the page timed out', async () => {
    state.tabPages = [tabPage([NOTE_ITEM], false)];

    renderSavedFeed();

    expect(await screen.findByTestId('note-card')).toHaveTextContent('partial relay data');
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No posts found/)).not.toBeInTheDocument();
  });

  it('keeps the empty state when any page was reachable', async () => {
    state.tabPages = [tabPage([], false), tabPage([], true)];

    renderSavedFeed();

    expect(await screen.findByText(/No posts found for "Saved"/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});

describe('HashtagFeedContent — unreachable relay reads are not reported as empty', () => {
  it('shows the retry state instead of "No posts found with #bitcoin" on a timeout', async () => {
    state.relayReachable = false;

    renderHashtag();

    expect(
      await screen.findByText("Couldn't reach any relay, so posts didn't load."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText('No posts found with #bitcoin.')).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    renderHashtag();

    expect(await screen.findByText('No posts found with #bitcoin.')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('renders partial data even when the read timed out', async () => {
    state.relayReachable = false;
    state.events = [NOTE];

    renderHashtag();

    expect(await screen.findByTestId('note-card')).toHaveTextContent('partial relay data');
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});

describe('GeotagFeedContent — unreachable relay reads are not reported as empty', () => {
  it('shows the retry state instead of "No posts found near" on a timeout', async () => {
    state.relayReachable = false;

    renderGeotag();

    expect(
      await screen.findByText("Couldn't reach any relay, so posts didn't load."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText('No posts found near 9q8yyk8yt.')).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    renderGeotag();

    expect(await screen.findByText('No posts found near 9q8yyk8yt.')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});
