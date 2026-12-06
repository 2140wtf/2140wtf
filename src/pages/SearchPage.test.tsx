/**
 * Search page reachability: a silent empty pool read must show a retry state,
 * not "No posts found", while partial results still render.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { LayoutStore, LayoutStoreContext } from '@/contexts/LayoutContext';
import { SearchPage } from './SearchPage';

const state = vi.hoisted(() => ({
  posts: [] as Array<{ id: string } & Record<string, unknown>>,
  isLoading: false,
  error: null as Error | null,
  relayReachable: null as boolean | null,
  reload: vi.fn(),
  accounts: [] as Array<Record<string, unknown>>,
  profilesError: false,
  profilesRelayReachable: true,
}));

vi.mock('@/hooks/useStreamPosts', () => ({
  useStreamPosts: () => ({
    posts: state.posts,
    isLoading: state.isLoading,
    error: state.error,
    relayReachable: state.relayReachable,
    reload: state.reload,
    newPostCount: 0,
    flushStreamBuffer: vi.fn(),
    flushedIds: new Set<string>(),
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  }),
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: { id: string } }) => (
    <div data-testid="note-card">{event.id}</div>
  ),
}));

vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () => ({
      nostr: {
        query: async () => [],
        group: () => ({ query: async () => [] }),
      },
    }),
  };
});

vi.mock('@/hooks/useSearchProfiles', () => ({
  useSearchProfiles: () => ({
    data: state.accounts,
    isLoading: false,
    isError: state.profilesError,
    relayReachable: state.profilesRelayReachable,
    refetch: vi.fn(),
    followedPubkeys: new Set<string>(),
  }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] }, isLoading: false }),
}));

vi.mock('@/hooks/useMutedAuthorFilter', () => ({
  useMutedAuthorFilter: () => ({ excludeMuted: (pks: string[]) => pks }),
}));

vi.mock('@/hooks/useUserLists', () => ({
  useUserLists: () => ({ lists: [] }),
  useMatchedListId: () => '',
}));

vi.mock('@/hooks/useFollowPacks', () => ({
  useFollowPacks: () => ({ data: [], isLoading: false }),
}));

vi.mock('@/hooks/useSavedFeeds', () => ({
  useSavedFeeds: () => ({
    savedFeeds: [],
    addSavedFeed: vi.fn(),
    isPending: false,
  }),
}));

vi.mock('@/hooks/useProfileTabs', () => ({
  useProfileTabs: () => ({ data: undefined, isLoading: false }),
}));

vi.mock('@/hooks/usePublishProfileTabs', () => ({
  usePublishProfileTabs: () => ({ publishProfileTabs: vi.fn(), isPending: false }),
}));

function renderPage(query = 'q=bitcoin') {
  window.history.pushState({}, '', `/search?${query}`);
  return render(
    <LayoutStoreContext.Provider value={new LayoutStore()}>
      <TestApp>
        <SearchPage />
      </TestApp>
    </LayoutStoreContext.Provider>,
  );
}

beforeEach(() => {
  state.posts = [];
  state.isLoading = false;
  state.error = null;
  state.relayReachable = null;
  state.reload.mockReset();
  state.accounts = [];
  state.profilesError = false;
  state.profilesRelayReachable = true;
});

describe('SearchPage — unreachable search reads are not reported as empty', () => {
  it('shows a retry state instead of "No posts found" when relays did not answer', async () => {
    state.relayReachable = false;

    renderPage();

    expect(await screen.findByText("Couldn't load search results.")).toBeInTheDocument();
    expect(screen.queryByText('No posts found matching your search.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(state.reload).toHaveBeenCalledTimes(1);
  });

  it('still shows "No posts found" for a reachable empty read', async () => {
    state.relayReachable = true;

    renderPage();

    expect(await screen.findByText('No posts found matching your search.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load search results.")).not.toBeInTheDocument();
  });

  it('keeps partial posts visible when the read timed out', async () => {
    state.relayReachable = false;
    state.posts = [{
      id: 'a'.repeat(64),
      pubkey: 'b'.repeat(64),
      kind: 1,
      created_at: 1_700_000_000,
      content: 'partial result',
      tags: [],
      sig: 'c'.repeat(128),
    }];

    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load search results.")).not.toBeInTheDocument();
  });
});

describe('SearchPage accounts — unreachable reads are not reported as empty', () => {
  it('shows a retry state instead of "No accounts found" when relays did not answer', async () => {
    state.profilesRelayReachable = false;

    renderPage('tab=accounts&q=alice');

    expect(await screen.findByText("Couldn't load accounts.")).toBeInTheDocument();
    expect(screen.queryByText('No accounts found matching your search.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
  });

  it('still shows "No accounts found" for a reachable empty read', async () => {
    state.profilesRelayReachable = true;

    renderPage('tab=accounts&q=alice');

    expect(await screen.findByText('No accounts found matching your search.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load accounts.")).not.toBeInTheDocument();
  });

  it('keeps partial account results when the read timed out', async () => {
    state.profilesRelayReachable = false;
    state.accounts = [{
      pubkey: 'e'.repeat(64),
      metadata: { name: 'Alice' },
      event: { tags: [] },
    }];

    renderPage('tab=accounts&q=alice');

    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load accounts.")).not.toBeInTheDocument();
  });
});
