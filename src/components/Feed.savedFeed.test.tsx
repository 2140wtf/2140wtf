import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { SavedFeedContent } from './Feed';
import type { SavedFeed } from '@/contexts/AppContext';

const state = vi.hoisted(() => ({
  isError: false,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/hooks/usePageRefresh', () => ({
  usePageRefresh: () => vi.fn(),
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
      isLoading: false,
      isError: state.isError,
      refetch: state.refetch,
      fetchNextPage: vi.fn(),
      hasNextPage: false,
      isFetchingNextPage: false,
    }),
  };
});

const FEED: SavedFeed = {
  id: 'saved-1',
  label: 'Saved search',
  filter: { kinds: [1] },
  vars: [],
  createdAt: 0,
};

function renderFeed() {
  return render(
    <TestApp>
      <SavedFeedContent feed={FEED} />
    </TestApp>,
  );
}

beforeEach(() => {
  state.isError = false;
  state.refetch.mockReset();
});

describe('SavedFeedContent — failed tab reads are not reported as empty', () => {
  it('shows a retry state instead of "No posts found" when the tab read fails', async () => {
    state.isError = true;

    renderFeed();

    expect(await screen.findByText('Couldn\'t load posts for "Saved search".')).toBeInTheDocument();
    expect(screen.queryByText(/No posts found for "Saved search"/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows "No posts found" for a successful empty read', async () => {
    renderFeed();

    expect(await screen.findByText(/No posts found for "Saved search"/)).toBeInTheDocument();
    expect(screen.queryByText('Couldn\'t load posts for "Saved search".')).not.toBeInTheDocument();
  });
});
