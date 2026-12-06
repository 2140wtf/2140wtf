/**
 * Poll feeds: `usePollFeed` reports whether the primary relay read was answered.
 * A timed-out read must not render "No polls found. Check back soon!" — the
 * polls may exist and only the fetch failed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { PollListFeed } from './PollListFeed';
import { PollCubeFeed } from './PollCubeFeed';
import type { PollFeedRead } from '@/hooks/usePollFeed';

const POLL: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 1068,
  created_at: 1_700_000_000,
  content: 'Which one?',
  tags: [['option', '1', 'Yes'], ['option', '2', 'No']],
  sig: 'f'.repeat(128),
};

const feed = vi.hoisted(() => ({
  data: undefined as PollFeedRead | undefined,
  isLoading: false,
  isFetching: false,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/usePollFeed', () => ({
  usePollFeed: () => feed,
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: NostrEvent }) => <div data-testid="note-card">{event.content}</div>,
}));

vi.mock('@/components/PollCubeCard', () => ({
  PollCubeCard: ({ title }: { title: string }) => <div data-testid="poll-cube">{title}</div>,
}));

beforeEach(() => {
  feed.data = { events: [], relayReachable: true };
  feed.isLoading = false;
  feed.isFetching = false;
  feed.refetch = vi.fn();
});

describe('PollListFeed — unreachable poll reads are not reported as empty', () => {
  it('shows the retry state instead of "No polls found" when no relay answered', async () => {
    feed.data = { events: [], relayReachable: false };

    render(<PollListFeed />);

    expect(
      await screen.findByText("Couldn't reach any relay, so polls didn't load."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText('No polls found. Check back soon!')).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero polls', async () => {
    feed.data = { events: [], relayReachable: true };

    render(<PollListFeed />);

    expect(await screen.findByText('No polls found. Check back soon!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('still renders partial polls when the read timed out', async () => {
    feed.data = { events: [POLL], relayReachable: false };

    render(<PollListFeed />);

    expect(await screen.findByText('Which one?')).toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't reach any relay, so polls didn't load."),
    ).not.toBeInTheDocument();
  });

  it('re-runs the read when Retry is pressed', async () => {
    feed.data = { events: [], relayReachable: false };

    render(<PollListFeed />);
    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));

    await waitFor(() => expect(feed.refetch).toHaveBeenCalled());
  });
});

describe('PollCubeFeed — unreachable poll reads are not reported as empty', () => {
  it('shows the retry state instead of "No polls found" when no relay answered', async () => {
    feed.data = { events: [], relayReachable: false };

    render(<PollCubeFeed />);

    expect(
      await screen.findByText("Couldn't reach any relay, so polls didn't load."),
    ).toBeInTheDocument();
    expect(screen.queryByText('No polls found. Check back soon!')).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero polls', async () => {
    feed.data = { events: [], relayReachable: true };

    render(<PollCubeFeed />);

    expect(await screen.findByText('No polls found. Check back soon!')).toBeInTheDocument();
  });

  it('still renders partial polls when the read timed out', async () => {
    feed.data = { events: [POLL], relayReachable: false };

    render(<PollCubeFeed />);

    expect(await screen.findByText('Which one?')).toBeInTheDocument();
  });
});
