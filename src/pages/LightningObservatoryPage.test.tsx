/**
 * LightningObservatoryPage comments honesty: a failed relay read must render
 * "Couldn't load comments" with a retry, not the "No comments yet" empty copy.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  comments: {
    data: undefined as unknown,
    isLoading: false,
    isError: false,
    relayReachable: true as boolean | undefined,
    refetch: vi.fn(),
  },
}));

vi.mock('@unhead/react', () => ({ useSeoMeta: () => {} }));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: { appName: '2140.wtf' } }),
}));

vi.mock('@/hooks/useLightningObservatory', () => ({
  useLightningNetworkStats: () => ({
    data: {
      nodeCount: 1,
      channelCount: 2,
      totalCapacity: 3,
      avgChannelSize: 4,
      maxChannelSize: 5,
      blockHeight: 6,
      source: 'live',
    },
    isLoading: false,
    isError: false,
    dataUpdatedAt: Date.now(),
    refetch: vi.fn(),
    isRefetching: false,
  }),
}));

vi.mock('@/hooks/useComments', () => ({
  useComments: () => mocks.comments,
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/components/ComposeBox', () => ({
  ComposeBox: () => <div data-testid="compose-box" />,
}));

vi.mock('@/components/ThreadedReplyList', () => ({
  FlatThreadedReplyList: () => <div data-testid="reply-list" />,
}));

import { LightningObservatoryPage } from './LightningObservatoryPage';

function renderPage() {
  return render(
    <MemoryRouter>
      <LightningObservatoryPage />
    </MemoryRouter>,
  );
}

describe('LightningObservatoryPage comment states', () => {
  beforeEach(() => {
    mocks.comments = {
      data: { topLevelComments: [], getDirectReplies: () => [] },
      isLoading: false,
      isError: false,
      relayReachable: true,
      refetch: vi.fn(),
    };
  });

  it('shows a retry state instead of "No comments yet" when the read fails', () => {
    mocks.comments = {
      data: undefined,
      isLoading: false,
      isError: true,
      relayReachable: true,
      refetch: vi.fn(),
    };

    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent(/couldn't load comments/i);
    expect(screen.queryByText(/no comments yet/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('compose-box')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    expect(mocks.comments.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows the empty copy after a successful empty read', () => {
    renderPage();

    expect(screen.getByText(/no comments yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('compose-box')).toBeInTheDocument();
  });

  it('shows a retry state instead of "No comments yet" when the read times out empty', () => {
    mocks.comments = {
      data: { topLevelComments: [], getDirectReplies: () => [] },
      isLoading: false,
      isError: false,
      relayReachable: false,
      refetch: vi.fn(),
    };

    renderPage();

    expect(screen.getByRole('alert')).toHaveTextContent(/couldn't load comments/i);
    expect(screen.queryByText(/no comments yet/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    expect(mocks.comments.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps partial comments visible when the read timed out', () => {
    mocks.comments = {
      data: {
        topLevelComments: [{
          id: 'b'.repeat(64),
          pubkey: 'c'.repeat(64),
          kind: 1111,
          created_at: 1_700_000_000,
          content: 'hello',
          tags: [],
          sig: 'd'.repeat(128),
        }],
        getDirectReplies: () => [],
      },
      isLoading: false,
      isError: false,
      relayReachable: false,
      refetch: vi.fn(),
    };

    renderPage();

    expect(screen.getByTestId('reply-list')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/no comments yet/i)).not.toBeInTheDocument();
  });
});
