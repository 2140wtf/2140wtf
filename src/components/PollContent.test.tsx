import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { NostrEvent } from '@nostrify/nostrify';

import { PollContent } from './PollContent';

const PUBKEY = 'a'.repeat(64);

const mocks = vi.hoisted(() => ({
  pollVotes: {
    data: undefined as NostrEvent[] | undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
}));

vi.mock('@/hooks/usePollVotes', () => ({
  usePollVotes: () => mocks.pollVotes,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: PUBKEY } }),
}));

vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutate: vi.fn() }),
}));

vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ isEnabled: () => true }),
}));

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/hooks/usePollsView', () => ({
  usePollsView: () => 'flat',
}));

vi.mock('@/hooks/useAuthors', () => ({
  useAuthors: () => ({ data: new Map() }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: undefined }),
}));

vi.mock('@/components/NoteContent', () => ({
  NoteContent: ({ event }: { event: NostrEvent }) => <span>{event.content}</span>,
}));

vi.mock('@/components/HostedPollCube', () => ({
  HostedPollCube: () => null,
}));

vi.mock('@/components/ZapDialog', () => ({
  ZapDialog: () => null,
}));

function makePoll(expired = false): NostrEvent {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: 'poll-id',
    pubkey: 'b'.repeat(64),
    kind: 1068,
    created_at: now - 3600,
    content: 'Which ones?',
    sig: 'sig',
    tags: [
      ['option', 'one', 'One'],
      ['option', 'two', 'Two'],
      ['polltype', 'multiplechoice'],
      ...(expired ? [['endsAt', String(now - 60)]] : []),
    ],
  };
}

function vote(pubkey: string, options: string[]): NostrEvent {
  return {
    id: `${pubkey}-${options.join('-')}`,
    pubkey,
    kind: 1018,
    created_at: 1000,
    content: '',
    sig: 'sig',
    tags: options.map((option) => ['response', option]),
  };
}

function renderPoll(event = makePoll()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PollContent event={event} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.pollVotes.data = undefined;
  mocks.pollVotes.isLoading = false;
  mocks.pollVotes.isError = false;
  mocks.pollVotes.refetch = vi.fn();
});

describe('PollContent vote states', () => {
  it('shows a loading placeholder instead of an authoritative zero', () => {
    mocks.pollVotes.isLoading = true;

    renderPoll();

    expect(screen.getByText('Loading votes…')).toBeInTheDocument();
    expect(screen.queryByText('0 votes')).toBeNull();
  });

  it('shows a retry affordance and disables voting when the vote read fails', () => {
    mocks.pollVotes.isError = true;

    renderPoll();

    const retry = screen.getByText("Couldn't load votes · Retry");
    expect(retry).toBeInTheDocument();
    expect(screen.queryByText('0 votes')).toBeNull();

    const voteButton = screen.getByRole('button', { name: 'Vote' });
    expect(voteButton).toBeDisabled();

    fireEvent.click(retry);
    expect(mocks.pollVotes.refetch).toHaveBeenCalledTimes(1);
  });

  it('labels the headline count as distinct voters for multi-choice polls', () => {
    // Three voters, four selections: A picked both, B picked two, C picked one.
    mocks.pollVotes.data = [
      vote('a', ['one', 'two']),
      vote('b', ['two']),
      vote('c', ['one']),
    ];

    renderPoll(makePoll(true));

    expect(screen.getByText('3 votes')).toBeInTheDocument();
    expect(screen.queryByText('4 votes')).toBeNull();
    // Percentages stay selection-based: 2 of 4 selections each.
    expect(screen.getAllByText('50%')).toHaveLength(2);
  });
});
