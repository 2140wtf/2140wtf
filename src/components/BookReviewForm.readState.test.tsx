/**
 * BookReviewFormDialog: when the existing-review read fails, the dialog must
 * not pretend the user has no review and hand them an empty "Write a Review"
 * form (publishing would overwrite the addressable review event).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { BookReviewFormDialog } from './BookReviewForm';
import type { BookReview } from '@/lib/bookstr';

const state = vi.hoisted(() => ({
  existing: undefined as { event: { id: string }; review: BookReview } | null | undefined,
  isLoading: false,
  isError: false,
  relayReachable: true as boolean | undefined,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({
    user: { pubkey: 'a'.repeat(64), method: 'extension' },
  }),
}));

vi.mock('@/hooks/useBookReviews', () => ({
  useUserBookReview: () => ({
    data: state.existing,
    isLoading: state.isLoading,
    isError: state.isError,
    relayReachable: state.relayReachable,
    refetch: state.refetch,
  }),
  usePublishReview: () => ({ mutate: vi.fn(), isPending: false }),
}));

async function renderDialog() {
  render(
    <TestApp>
      <BookReviewFormDialog isbn="9780140328721">
        <button type="button">Open review</button>
      </BookReviewFormDialog>
    </TestApp>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Open review' }));
}

beforeEach(() => {
  state.existing = null;
  state.isLoading = false;
  state.isError = false;
  state.relayReachable = true;
  state.refetch.mockReset();
});

describe('BookReviewFormDialog existing-review read state', () => {
  it('does not present an empty write form when the read failed', async () => {
    state.isError = true;
    state.existing = undefined;

    await renderDialog();

    expect(await screen.findByText("Couldn't load your existing review.")).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Write a Review' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publish Review/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('does not present an empty write form when the read never reached a relay', async () => {
    state.relayReachable = false;

    await renderDialog();

    expect(await screen.findByText("Couldn't load your existing review.")).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Write a Review' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Publish Review/ })).not.toBeInTheDocument();
  });

  it('shows the write form only after a successful empty read', async () => {
    await renderDialog();

    expect(await screen.findByRole('heading', { name: 'Write a Review' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Publish Review/ })).toBeInTheDocument();
  });

  it('prefills the form and titles it "Edit Review" when a review exists', async () => {
    state.existing = {
      event: { id: 'd'.repeat(64) },
      review: { isbn: '9780140328721', content: 'Already reviewed this one' },
    };

    await renderDialog();

    expect(await screen.findByRole('heading', { name: 'Edit Review' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Already reviewed this one')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Update Review/ })).toBeInTheDocument();
  });
});
