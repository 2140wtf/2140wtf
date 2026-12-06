import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import { LayoutStore, LayoutStoreContext } from '@/contexts/LayoutContext';
import { EventsFeedPage } from './EventsFeedPage';

const EVENT: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 31922,
  created_at: 1_700_000_000,
  content: 'A bitcoin meetup',
  tags: [
    ['d', 'meetup-1'],
    ['title', 'Bitcoin Meetup'],
  ],
  sig: 'f'.repeat(128),
};

const state = vi.hoisted(() => ({
  pages: [] as unknown[],
}));

vi.mock('@/hooks/useFeed', () => ({
  useFeed: () => ({
    data: { pages: state.pages },
    isPending: false,
    isLoading: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetching: false,
    isError: false,
    isFetchNextPageError: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('@/hooks/useFeedTab', () => ({
  useFeedTab: () => ['global', vi.fn()],
}));

vi.mock('@/hooks/usePageRefresh', () => ({
  usePageRefresh: () => vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useIsOnline', () => ({
  useIsOnline: () => true,
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: () => <div data-testid="note-card" />,
}));

vi.mock('@/components/KindInfoButton', () => ({
  KindInfoButton: () => null,
}));

vi.mock('@/components/events/CreateEventDialog', () => ({
  CreateEventDialog: () => null,
}));

function renderPage() {
  return render(
    <LayoutStoreContext.Provider value={new LayoutStore()}>
      <TestApp>
        <EventsFeedPage />
      </TestApp>
    </LayoutStoreContext.Provider>,
  );
}

beforeEach(() => {
  state.pages = [];
});

describe('EventsFeedPage — unreachable relay reads are not reported as an empty calendar', () => {
  it('shows the retry state instead of "No calendar events found" when the read timed out', async () => {
    state.pages = [{ items: [], relayReachable: false, oldestQueryTimestamp: 0, rawCount: 0 }];

    renderPage();

    expect(
      await screen.findByText(/Couldn't reach any relay, so calendar events didn't load/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(screen.queryByText(/No calendar events found/)).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    state.pages = [{ items: [], relayReachable: true, oldestQueryTimestamp: 0, rawCount: 0 }];

    renderPage();

    expect(
      await screen.findByText('No calendar events found. Check your relay connections or try again later.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('renders partial events even when a page timed out', async () => {
    state.pages = [
      {
        items: [{ event: EVENT }],
        relayReachable: false,
        oldestQueryTimestamp: EVENT.created_at,
        rawCount: 1,
      },
    ];

    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });
});
