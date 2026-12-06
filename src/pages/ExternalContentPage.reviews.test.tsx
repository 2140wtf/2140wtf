/**
 * Reviews tab read-state: a failed or timed-out review read must render an
 * error + Retry, never "No reviews yet". Genuine empty and partial results
 * must still render their normal states.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import { BookContentTabs } from './ExternalContentPage';
import type { BookReviewItem } from '@/hooks/useBookReviews';

const state = vi.hoisted(() => ({
  data: [] as Array<{ event: { id: string }; review: { content: string } }>,
  isLoading: false,
  isFetching: false,
  isError: false,
  relayReachable: true as boolean | undefined,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useBookReviews', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useBookReviews')>();
  return {
    ...actual,
    useBookReviews: () => ({
      data: state.data,
      isLoading: state.isLoading,
      isFetching: state.isFetching,
      isError: state.isError,
      relayReachable: state.relayReachable,
      refetch: state.refetch,
    }),
  };
});

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: { metadata: { name: 'Alice' } }, isLoading: false }),
}));

vi.mock('@/hooks/useProfileUrl', () => ({
  useProfileUrl: () => '/p/alice',
}));

function reviewItem(id: string): BookReviewItem {
  const event: NostrEvent = {
    id: id.repeat(64),
    pubkey: 'b'.repeat(64),
    kind: 31985,
    created_at: 1_700_000_000,
    content: 'Loved it',
    tags: [['d', 'isbn:9780140328721'], ['k', 'isbn']],
    sig: 'c'.repeat(128),
  };
  return {
    event,
    review: { isbn: '9780140328721', content: 'Loved it' },
  };
}

async function renderReviewsTab() {
  render(
    <TestApp>
      <BookContentTabs
        isbn="9780140328721"
        commentRoot={undefined}
        orderedReplies={[]}
        commentsLoading={false}
        commentsError={false}
        onRetry={vi.fn()}
      />
    </TestApp>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /^Reviews/ }));
}

beforeEach(() => {
  state.data = [];
  state.isLoading = false;
  state.isFetching = false;
  state.isError = false;
  state.relayReachable = true;
  state.refetch.mockReset();
});

describe('BookContentTabs reviews read state', () => {
  it('shows an error + Retry when the review read throws', async () => {
    state.isError = true;

    await renderReviewsTab();

    expect(await screen.findByText("Couldn't load reviews.")).toBeInTheDocument();
    expect(screen.queryByText('No reviews yet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows an error + Retry when the read times out unreachable', async () => {
    state.relayReachable = false;

    await renderReviewsTab();

    expect(await screen.findByText("Couldn't load reviews.")).toBeInTheDocument();
    expect(screen.queryByText('No reviews yet')).not.toBeInTheDocument();
  });

  it('still shows the genuine empty copy after a successful empty read', async () => {
    await renderReviewsTab();

    expect(await screen.findByText('No reviews yet')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load reviews.")).not.toBeInTheDocument();
  });

  it('keeps partial reviews visible when the read timed out', async () => {
    state.relayReachable = false;
    state.data = [reviewItem('a')];

    await renderReviewsTab();

    expect(await screen.findByText('Loved it')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load reviews.")).not.toBeInTheDocument();
    expect(screen.queryByText('No reviews yet')).not.toBeInTheDocument();
  });
});
