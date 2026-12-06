/**
 * Sidebar widgets: a timed-out relay read resolves empty/null through NPool.
 * The widgets must say the relay was unreachable (and offer a retry) instead of
 * claiming there is no content; a genuine answered-empty read keeps its copy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import { FeedWidget } from './FeedWidget';
import { MusicWidget } from './MusicWidget';
import { PhotoWidget } from './PhotoWidget';

const NOTE: NostrEvent = {
  id: 'e'.repeat(64),
  pubkey: 'd'.repeat(64),
  kind: 1,
  created_at: 1_700_000_000,
  content: 'partial widget data',
  tags: [],
  sig: 'f'.repeat(128),
};

const relay = vi.hoisted(() => ({
  result: { data: [] as NostrEvent[], relayReachable: true },
  calls: 0,
}));

vi.mock('@/lib/relayQuery', () => ({
  queryWithReachability: vi.fn(async () => {
    relay.calls += 1;
    return relay.result;
  }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
}));

vi.mock('@/hooks/useCuratorFollowList', () => ({
  useCuratorFollowList: () => ({ data: [] }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: undefined }),
}));

beforeEach(() => {
  relay.result = { data: [], relayReachable: true };
  relay.calls = 0;
});

function renderFeedWidget(emptyMessage?: string) {
  return render(
    <TestApp>
      <FeedWidget
        kinds={[1]}
        feedPath="/feed"
        feedLabel="View all"
        emptyMessage={emptyMessage}
      />
    </TestApp>,
  );
}

describe('FeedWidget — unreachable reads are not reported as empty', () => {
  it('shows the retry state instead of the empty copy when no relay answered', async () => {
    relay.result = { data: [], relayReachable: false };

    renderFeedWidget('No content yet.');

    expect(
      await screen.findByText("Couldn't reach any relay, so this feed didn't load."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText('No content yet.')).not.toBeInTheDocument();
  });

  it('keeps the genuine empty copy when a relay answered with zero events', async () => {
    relay.result = { data: [], relayReachable: true };

    renderFeedWidget('No content yet.');

    expect(await screen.findByText('No content yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('still renders partial data even though the read timed out', async () => {
    relay.result = { data: [NOTE], relayReachable: false };

    renderFeedWidget('No content yet.');

    expect(await screen.findByText('partial widget data')).toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't reach any relay, so this feed didn't load."),
    ).not.toBeInTheDocument();
  });

  it('re-runs the read when Retry is pressed', async () => {
    relay.result = { data: [], relayReachable: false };

    renderFeedWidget('No content yet.');
    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));

    await waitFor(() => expect(relay.calls).toBeGreaterThan(1));
  });
});

describe('MusicWidget / PhotoWidget — unreachable reads are not reported as empty', () => {
  it('MusicWidget shows the retry state instead of "No music yet."', async () => {
    relay.result = { data: [], relayReachable: false };

    render(
      <TestApp>
        <MusicWidget />
      </TestApp>,
    );

    expect(
      await screen.findByText("Couldn't reach any relay, so music didn't load."),
    ).toBeInTheDocument();
    expect(screen.queryByText('No music yet.')).not.toBeInTheDocument();
  });

  it('MusicWidget keeps "No music yet." when a relay answered empty', async () => {
    relay.result = { data: [], relayReachable: true };

    render(
      <TestApp>
        <MusicWidget />
      </TestApp>,
    );

    expect(await screen.findByText('No music yet.')).toBeInTheDocument();
  });

  it('PhotoWidget shows the retry state instead of "No photos yet."', async () => {
    relay.result = { data: [], relayReachable: false };

    render(
      <TestApp>
        <PhotoWidget />
      </TestApp>,
    );

    expect(
      await screen.findByText("Couldn't reach any relay, so photos didn't load."),
    ).toBeInTheDocument();
    expect(screen.queryByText('No photos yet.')).not.toBeInTheDocument();
  });

  it('PhotoWidget keeps "No photos yet." when a relay answered empty', async () => {
    relay.result = { data: [], relayReachable: true };

    render(
      <TestApp>
        <PhotoWidget />
      </TestApp>,
    );

    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
  });
});
