/**
 * Trends page: a timed-out sorted feed reads empty from the pool. The page must
 * not claim "No hot posts right now" when no relay answered.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import { TrendsPage } from './TrendsPage';

const NOTE: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'trending post',
  tags: [],
  sig: 'f'.repeat(128),
};

const state = vi.hoisted(() => ({
  pages: [] as unknown[],
}));

vi.mock('@/hooks/useTrending', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useTrending')>();
  return {
    ...actual,
    useInfiniteSortedPosts: () => ({
      data: { pages: state.pages },
      isPending: false,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
  };
});

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/components/ClientUsersChart', () => ({
  ClientUsersChart: () => <div data-testid="client-users-chart" />,
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: NostrEvent }) => (
    <div data-testid="note-card">{event.content}</div>
  ),
}));

function page(events: NostrEvent[], relayReachable: boolean) {
  return { events, relayReachable };
}

beforeEach(() => {
  state.pages = [];
});

describe('TrendsPage — unreachable sorted reads are not reported as empty', () => {
  it('shows the retry state instead of "No hot posts" when every page timed out', async () => {
    state.pages = [page([], false)];

    render(
      <TestApp>
        <TrendsPage />
      </TestApp>,
    );

    expect(
      await screen.findByText("Couldn't reach any relay, so trending posts didn't load."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText('No hot posts right now.')).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    state.pages = [page([], true)];

    render(
      <TestApp>
        <TrendsPage />
      </TestApp>,
    );

    expect(await screen.findByText('No hot posts right now.')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('renders partial posts even when a page timed out', async () => {
    state.pages = [page([NOTE], false)];

    render(
      <TestApp>
        <TrendsPage />
      </TestApp>,
    );

    expect(await screen.findByTestId('note-card')).toHaveTextContent('trending post');
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});
