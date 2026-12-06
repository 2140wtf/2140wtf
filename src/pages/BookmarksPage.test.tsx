import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { BookmarksPage } from './BookmarksPage';

const state = vi.hoisted(() => ({
  events: [] as unknown[],
  isLoading: false,
  isLoadingEvents: false,
  bookmarkedIds: [] as string[],
  isError: false,
  relayReachable: true as boolean | undefined,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useBookmarks', () => ({
  useBookmarks: () => ({
    events: state.events,
    isLoading: state.isLoading,
    isLoadingEvents: state.isLoadingEvents,
    bookmarkedIds: state.bookmarkedIds,
    isError: state.isError,
    relayReachable: state.relayReachable,
    refetch: state.refetch,
  }),
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: { id: string } }) => (
    <div data-testid="note-card">{event.id}</div>
  ),
}));

function renderPage() {
  return render(
    <TestApp>
      <BookmarksPage />
    </TestApp>,
  );
}

beforeEach(() => {
  state.events = [];
  state.isLoading = false;
  state.isLoadingEvents = false;
  state.bookmarkedIds = [];
  state.isError = false;
  state.relayReachable = true;
  state.refetch.mockReset();
});

describe('BookmarksPage — failed reads are not reported as empty', () => {
  it('shows a retry state instead of "No bookmarks yet" when the read fails', async () => {
    state.isError = true;

    renderPage();

    expect(await screen.findByText("Couldn't load your bookmarks.")).toBeInTheDocument();
    expect(screen.queryByText('No bookmarks yet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows "No bookmarks yet" for a successful empty read', async () => {
    renderPage();

    expect(await screen.findByText('No bookmarks yet')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your bookmarks.")).not.toBeInTheDocument();
  });

  it('keeps cached bookmarks visible when a background read failed', async () => {
    state.isError = true;
    state.bookmarkedIds = ['b'.repeat(64)];
    state.events = [{ id: 'b'.repeat(64) }];

    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your bookmarks.")).not.toBeInTheDocument();
  });

  it('shows a retry state instead of "No bookmarks yet" when the read times out empty', async () => {
    state.relayReachable = false;

    renderPage();

    expect(await screen.findByText("Couldn't load your bookmarks.")).toBeInTheDocument();
    expect(screen.queryByText('No bookmarks yet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps cached bookmarks visible when the read timed out', async () => {
    state.relayReachable = false;
    state.bookmarkedIds = ['b'.repeat(64)];
    state.events = [{ id: 'b'.repeat(64) }];

    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your bookmarks.")).not.toBeInTheDocument();
  });
});
