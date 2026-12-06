import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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

vi.mock('@/hooks/useFeed', () => ({
  useFeed: () => ({
    data: { pages: [{ items: [{ event: EVENT }] }] },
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

describe('EventsFeedPage — search copy is honest about filtering loaded events', () => {
  it('labels the input as filtering the loaded feed', async () => {
    renderPage();

    expect(await screen.findByPlaceholderText('Filter loaded events, places, #tags')).toBeInTheDocument();
  });

  it('says "No loaded events match" when the filter hides every loaded event', async () => {
    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Filter loaded events, places, #tags'), {
      target: { value: 'zzz-no-such-event' },
    });

    expect(await screen.findByText('No loaded events match these filters.')).toBeInTheDocument();
    expect(screen.queryByText('No events match these filters.')).not.toBeInTheDocument();
  });
});
