/**
 * Notifications page reachability: a silent pool timeout must show the
 * retry state, not "No notifications yet", while cached/partial groups win.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { LayoutStore, LayoutStoreContext } from '@/contexts/LayoutContext';
import { NotificationsPage } from './NotificationsPage';

const state = vi.hoisted(() => ({
  groupedItems: [] as Array<Record<string, unknown>>,
  isLoading: false,
  hasFetched: true,
  isError: false,
  relayReachable: true as boolean | undefined,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useNotifications', () => ({
  useNotifications: () => ({
    items: state.groupedItems.flatMap((group) => (group.actors as unknown[]) ?? []),
    groupedItems: state.groupedItems,
    newNotificationIds: new Set<string>(),
    hasUnread: false,
    markAsRead: vi.fn(),
    markIdsRead: vi.fn(),
    markAsReadError: null,
    retryMarkAsRead: vi.fn(),
    isLoading: state.isLoading,
    hasFetched: state.hasFetched,
    isError: state.isError,
    relayReachable: state.relayReachable,
    error: null,
    refetch: state.refetch,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useHasUnreadMessages', () => ({
  useHasUnreadMessages: () => ({ unreadConversations: [] }),
}));

vi.mock('@/hooks/useGroupChatHasUnread', () => ({
  useGroupChatHasUnread: () => ({ unreadGroups: [] }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useWotReplyTrust', () => ({
  useWotReplyTrust: () => ({ isTrusted: () => true }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: undefined, isLoading: false }),
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: { id: string } }) => (
    <div data-testid="note-card">{event.id}</div>
  ),
}));

vi.mock('@/components/ProfileHoverCard', () => ({
  ProfileHoverCard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const MENTION = {
  id: 'b'.repeat(64),
  pubkey: 'c'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'hi',
  tags: [],
  sig: 'd'.repeat(128),
};

const GROUP = {
  key: MENTION.id,
  kind: 1,
  actors: [{ event: MENTION }],
  isNew: false,
  newestAt: MENTION.created_at,
};

function renderPage() {
  return render(
    <LayoutStoreContext.Provider value={new LayoutStore()}>
      <TestApp>
        <NotificationsPage />
      </TestApp>
    </LayoutStoreContext.Provider>,
  );
}

beforeEach(() => {
  state.groupedItems = [];
  state.isLoading = false;
  state.hasFetched = true;
  state.isError = false;
  state.relayReachable = true;
  state.refetch.mockReset();
});

describe('NotificationsPage — unreachable reads are not reported as empty', () => {
  it('shows a retry state instead of "No notifications yet" when relays did not answer', async () => {
    state.relayReachable = false;

    renderPage();

    expect(await screen.findByText("Couldn't reach any relay, so notifications didn't load.")).toBeInTheDocument();
    expect(screen.queryByText('No notifications yet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows "No notifications yet" for a reachable empty read', async () => {
    state.relayReachable = true;

    renderPage();

    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't reach any relay, so notifications didn't load.")).not.toBeInTheDocument();
  });

  it('keeps partial notifications visible when the read timed out', async () => {
    state.relayReachable = false;
    state.groupedItems = [GROUP];

    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't reach any relay, so notifications didn't load.")).not.toBeInTheDocument();
    expect(screen.queryByText('No notifications yet.')).not.toBeInTheDocument();
  });
});
