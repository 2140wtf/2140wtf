import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { PeopleListFeedTab } from './PeopleListDetailContent';
import { AppHandlerFeedTab } from '@/pages/AppHandlerDetailPage';

const state = vi.hoisted(() => ({
  isError: false,
  relayReachable: true,
  items: [] as Array<{ event: { id: string } & Record<string, unknown> }>,
  refetch: vi.fn(),
}));

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: { id: string } }) => (
    <div data-testid="note-card">{event.id}</div>
  ),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/useProfileFeed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useProfileFeed')>();
  return {
    ...actual,
    useTabFeed: () => ({
      data: {
        pages: [{
          relayReachable: state.relayReachable,
          items: state.items,
          oldestQueryTimestamp: 0,
          rawCount: state.items.length,
          fetchLimit: 15,
        }],
      },
      isLoading: false,
      isError: state.isError,
      refetch: state.refetch,
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
  };
});

beforeEach(() => {
  state.isError = false;
  state.relayReachable = true;
  state.items = [];
  state.refetch.mockReset();
});

describe('PeopleListFeedTab — failed tab reads are not reported as empty', () => {
  it('shows a retry state instead of "No posts from list members yet"', async () => {
    state.isError = true;

    render(
      <TestApp>
        <PeopleListFeedTab pubkeys={['b'.repeat(64)]} tabKey="list-1" />
      </TestApp>,
    );

    expect(await screen.findByText("Couldn't load posts from list members.")).toBeInTheDocument();
    expect(screen.queryByText('No posts from list members yet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows the genuine empty copy for a successful empty read', async () => {
    render(
      <TestApp>
        <PeopleListFeedTab pubkeys={['b'.repeat(64)]} tabKey="list-1" />
      </TestApp>,
    );

    expect(await screen.findByText('No posts from list members yet.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load posts from list members.")).not.toBeInTheDocument();
  });

  it('shows a retry state when the read times out empty', async () => {
    state.relayReachable = false;

    render(
      <TestApp>
        <PeopleListFeedTab pubkeys={['b'.repeat(64)]} tabKey="list-1" />
      </TestApp>,
    );

    expect(await screen.findByText("Couldn't load posts from list members.")).toBeInTheDocument();
    expect(screen.queryByText('No posts from list members yet.')).not.toBeInTheDocument();
  });

  it('keeps partial items visible when the read timed out', async () => {
    state.relayReachable = false;
    state.items = [{
      event: {
        id: 'd'.repeat(64),
        pubkey: 'b'.repeat(64),
        kind: 1,
        created_at: 1_700_000_000,
        content: 'partial',
        tags: [],
        sig: 'e'.repeat(128),
      },
    }];

    render(
      <TestApp>
        <PeopleListFeedTab pubkeys={['b'.repeat(64)]} tabKey="list-1" />
      </TestApp>,
    );

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load posts from list members.")).not.toBeInTheDocument();
  });
});

describe('AppHandlerFeedTab — failed tab reads are not reported as empty', () => {
  it('shows a retry state instead of "No posts from this app yet"', async () => {
    state.isError = true;

    render(
      <TestApp>
        <AppHandlerFeedTab addr={`31990:${'c'.repeat(64)}:app`} />
      </TestApp>,
    );

    expect(await screen.findByText("Couldn't load posts from this app.")).toBeInTheDocument();
    expect(screen.queryByText(/No posts from this app yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows the genuine empty copy for a successful empty read', async () => {
    render(
      <TestApp>
        <AppHandlerFeedTab addr={`31990:${'c'.repeat(64)}:app`} />
      </TestApp>,
    );

    expect(await screen.findByText(/No posts from this app yet/)).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load posts from this app.")).not.toBeInTheDocument();
  });

  it('shows a retry state when the read times out empty', async () => {
    state.relayReachable = false;

    render(
      <TestApp>
        <AppHandlerFeedTab addr={`31990:${'c'.repeat(64)}:app`} />
      </TestApp>,
    );

    expect(await screen.findByText("Couldn't load posts from this app.")).toBeInTheDocument();
    expect(screen.queryByText(/No posts from this app yet/)).not.toBeInTheDocument();
  });
});
