import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { ProfileSavedFeedContent } from './ProfilePage';

const state = vi.hoisted(() => ({
  isError: false,
  isPending: false,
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
      data: undefined,
      isPending: state.isPending,
      isError: state.isError,
      refetch: state.refetch,
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
  };
});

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
});
