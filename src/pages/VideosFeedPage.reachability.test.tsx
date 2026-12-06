import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { LayoutStore, LayoutStoreContext } from '@/contexts/LayoutContext';
import { VideosFeedPage } from './VideosFeedPage';

const state = vi.hoisted(() => ({
  hotPages: [] as unknown[],
}));

function hotQuery() {
  return {
    data: { pages: state.hotPages },
    isPending: false,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
  };
}

vi.mock('@/hooks/useTrending', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useTrending')>();
  return {
    ...actual,
    useInfiniteHotFeed: () => hotQuery(),
  };
});

vi.mock('@/hooks/useFeed', () => ({
  useFeed: () => hotQuery(),
}));

// Live-stream strip reads through the pool; keep it inert.
vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () =>
      ({
        nostr: {
          query: () => Promise.resolve([]),
        },
      }) as unknown as ReturnType<typeof actual.useNostr>,
  };
});

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useMutedAuthorFilter', () => ({
  useMutedAuthorFilter: () => ({
    mutedPubkeys: new Set<string>(),
    excludeMuted: (pubkeys: string[]) => pubkeys,
    mutedKey: '',
  }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
}));

vi.mock('@/hooks/useIsOnline', () => ({
  useIsOnline: () => true,
}));

function renderPage() {
  return render(
    <LayoutStoreContext.Provider value={new LayoutStore()}>
      <TestApp>
        <VideosFeedPage />
      </TestApp>
    </LayoutStoreContext.Provider>,
  );
}

beforeEach(() => {
  state.hotPages = [];
});

describe('VideosFeedPage — unreachable relay reads are not reported as an empty feed', () => {
  it('shows the retry state instead of "No videos found" when the global read timed out', async () => {
    state.hotPages = [{ events: [], relayReachable: false }];

    renderPage();

    expect(
      await screen.findByText(/Couldn't reach any relay, so videos didn't load/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText(/No videos found/)).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero videos', async () => {
    state.hotPages = [{ events: [], relayReachable: true }];

    renderPage();

    expect(
      await screen.findByText('No videos found. Check your relay connections or come back soon.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});
