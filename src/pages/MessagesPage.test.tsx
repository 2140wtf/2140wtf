import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import type { Nip17Conversation } from '@/hooks/useNip17Inbox';
import { MessagesPage } from './MessagesPage';

const mocks = vi.hoisted(() => ({
  inbox: {
    conversations: [] as unknown[],
    isLoading: false,
    loadError: null as string | null,
    relayReachable: true,
    retry: vi.fn(),
    addMessage: vi.fn(),
  },
  groups: {
    groups: [] as unknown[],
    isLoading: false,
    error: null as string | null,
  },
}));

vi.mock('@/hooks/useDmInbox', () => ({
  useDmInbox: () => mocks.inbox,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useDmReadCursors', () => ({
  useDmReadCursors: () => ({ getCursor: () => 0 }),
}));

vi.mock('@/hooks/useGroupChatContext', () => ({
  useGroupChatContext: () => ({
    ...mocks.groups,
    requiresNsec: false,
    createGroup: vi.fn(),
    defaultGroupRelays: [],
    joinFromWelcome: vi.fn(),
    getMessagesForGroup: () => [],
  }),
}));

vi.mock('@/hooks/useGroupChatHasUnread', () => ({
  useGroupChatHasUnread: () => ({ unreadGroups: [] }),
}));

vi.mock('@/components/group-chat/GroupList', () => ({
  GroupList: () => <div data-testid="group-list" />,
}));

vi.mock('@/components/group-chat/CreateGroupDialog', () => ({
  CreateGroupDialog: () => null,
}));

vi.mock('@/components/group-chat/JoinGroupDialog', () => ({
  JoinGroupDialog: () => null,
}));

function renderPage() {
  return render(
    <TestApp>
      <MessagesPage />
    </TestApp>,
  );
}

describe('MessagesPage honest empty vs failed states', () => {
  beforeEach(() => {
    mocks.inbox.conversations = [];
    mocks.inbox.isLoading = false;
    mocks.inbox.loadError = null;
    mocks.inbox.relayReachable = true;
    mocks.inbox.retry.mockReset();
    mocks.inbox.addMessage.mockReset();
    mocks.groups.groups = [];
    mocks.groups.isLoading = false;
    mocks.groups.error = null;
  });

  it('shows a retryable error instead of "No messages yet" when the inbox read failed', async () => {
    mocks.inbox.loadError = 'relay refused the read';

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load messages/);
    expect(screen.getByRole('alert')).toHaveTextContent('relay refused the read');
    expect(screen.queryByText('No messages yet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(mocks.inbox.retry).toHaveBeenCalledTimes(1);
  });

  it('shows the genuine empty state after a successful empty read', async () => {
    renderPage();

    expect(await screen.findByText('No messages yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows an unreachable relay error, not "No messages yet", when no relay answered', async () => {
    mocks.inbox.relayReachable = false;

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Couldn't reach any relay, so messages didn't load/,
    );
    expect(screen.queryByText('No messages yet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(mocks.inbox.retry).toHaveBeenCalledTimes(1);
  });

  it('still renders conversations when an unreachable read returned partial data', async () => {
    mocks.inbox.relayReachable = false;
    mocks.inbox.conversations = [
      {
        id: 'conversation-1',
        participants: ['b'.repeat(64)],
        messages: [
          {
            id: 'm1',
            wrapId: 'w1',
            kind: 14,
            sender: 'b'.repeat(64),
            recipients: ['a'.repeat(64)],
            content: 'hello',
            tags: [],
            createdAt: 1,
          },
        ],
        lastMessageAt: 1,
      },
    ] satisfies Nip17Conversation[];

    renderPage();

    expect(await screen.findByText('hello')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('shows skeletons, not the empty state, while the inbox is loading', async () => {
    mocks.inbox.isLoading = true;

    renderPage();

    expect(await screen.findByLabelText('Loading messages')).toBeInTheDocument();
    expect(screen.queryByText('No messages yet.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('still renders conversations when a failed read returned partial data', async () => {
    mocks.inbox.loadError = 'some relays timed out';
    mocks.inbox.conversations = [
      {
        id: 'conversation-1',
        participants: ['b'.repeat(64)],
        messages: [
          {
            id: 'm1',
            wrapId: 'w1',
            kind: 14,
            sender: 'b'.repeat(64),
            recipients: ['a'.repeat(64)],
            content: 'hello',
            tags: [],
            createdAt: 1,
          },
        ],
        lastMessageAt: 1,
      },
    ] satisfies Nip17Conversation[];

    renderPage();

    expect(await screen.findByText('hello')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not render a group-chat error as an empty group list', async () => {
    mocks.groups.error = 'group relay failed';

    renderPage();

    fireEvent.mouseDown(await screen.findByRole('tab', { name: /private groups/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load groups/);
    expect(screen.getByRole('alert')).toHaveTextContent('group relay failed');
    expect(screen.queryByTestId('group-list')).not.toBeInTheDocument();
  });
});
