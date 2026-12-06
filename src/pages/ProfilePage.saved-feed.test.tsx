import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { ProfileSavedFeedContent } from './ProfilePage';

const state = vi.hoisted(() => ({
  isError: false,
  isPending: false,
  relayReachable: true,
  items: [] as Array<{ event: { id: string } }>,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useResolveTabFilter', () => ({
  useResolveTabFilter: () => ({ filter: { kinds: [1] }, isLoading: false }),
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
      isPending: state.isPending,
      isError: state.isError,
      refetch: state.refetch,
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
  };
});

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: { id: string } }) => (
    <div data-testid="note-card">{event.id}</div>
  ),
}));

const FEED = { label: 'Saved', filter: { kinds: [1] } };

function renderFeed() {
  return render(
    <TestApp>
      <ProfileSavedFeedContent feed={FEED} vars={[]} ownerPubkey={'b'.repeat(64)} />
    </TestApp>,
  );
}

beforeEach(() => {
  state.isError = false;
  state.isPending = false;
  state.relayReachable = true;
  state.items = [];
  state.refetch.mockReset();
});

describe('ProfileSavedFeedContent — failed reads are not reported as empty', () => {
  it('shows a retry state instead of "No posts found" when the tab read fails', async () => {
    state.isError = true;

    renderFeed();

    expect(await screen.findByText('Couldn\'t load posts for "Saved".')).toBeInTheDocument();
    expect(screen.queryByText('No posts found for "Saved".')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows "No posts found" for a successful empty read', async () => {
    renderFeed();

    expect(await screen.findByText('No posts found for "Saved".')).toBeInTheDocument();
    expect(screen.queryByText('Couldn\'t load posts for "Saved".')).not.toBeInTheDocument();
  });

  it('shows a retry state instead of "No posts found" when the read times out empty', async () => {
    state.relayReachable = false;

    renderFeed();

    expect(await screen.findByText('Couldn\'t load posts for "Saved".')).toBeInTheDocument();
    expect(screen.queryByText('No posts found for "Saved".')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps partial items visible when the read timed out', async () => {
    state.relayReachable = false;
    state.items = [{ event: { id: 'a'.repeat(64) } }];

    renderFeed();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText('Couldn\'t load posts for "Saved".')).not.toBeInTheDocument();
  });
});
