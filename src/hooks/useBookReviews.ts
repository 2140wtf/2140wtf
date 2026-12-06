import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNostr } from '@nostrify/react';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { usePublishPreferences } from '@/hooks/usePublishPreferences';
import { queryWithReachability } from '@/lib/relayQuery';
import type { NostrEvent } from '@nostrify/nostrify';
import {
  BOOKSTR_KINDS,
  validateBookReview,
  parseBookReview,
  type BookReview,
} from '@/lib/bookstr';

/** One parsed review event. */
export type BookReviewItem = { event: NostrEvent; review: BookReview };

/** Deadline for the reviews read; the pool resolves partial/empty on timeout. */
const REVIEWS_TIMEOUT_MS = 5_000;

/**
 * Fetch all reviews for a book by ISBN.
 *
 * Uses `queryWithReachability` so a relay timeout/throw is not mistaken for
 * "no reviews yet": `isError` reports a thrown read and `relayReachable` false
 * means no relay answered within the deadline (the data may be partial).
 */
export function useBookReviews(isbn: string) {
  const { nostr } = useNostr();

  const query = useQuery<{ reviews: BookReviewItem[]; relayReachable: boolean }>({
    queryKey: ['book-reviews', isbn],
    queryFn: async ({ signal }) => {
      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query([{
            kinds: [BOOKSTR_KINDS.BOOK_REVIEW],
            '#d': [`isbn:${isbn}`],
            limit: 100,
          }], { signal: readSignal }),
        signal,
        REVIEWS_TIMEOUT_MS,
      );

      // Filter and parse valid reviews
      const reviews: BookReviewItem[] = [];
      for (const event of read.data) {
        if (!validateBookReview(event)) continue;
        const review = parseBookReview(event);
        if (review) {
          reviews.push({ event, review });
        }
      }

      return {
        reviews: reviews.sort((a, b) => b.event.created_at - a.event.created_at),
        relayReachable: read.relayReachable,
      };
    },
    enabled: !!isbn,
    staleTime: 2 * 60 * 1000, // 2 minutes
  });

  return {
    ...query,
    /** The parsed reviews (unchanged shape for existing callers). */
    data: query.data?.reviews,
    /**
     * Whether the reviews read completed before its deadline. False with no
     * reviews means the relays did not answer — not "no reviews".
     */
    relayReachable: query.data?.relayReachable,
  };
}

/** Deadline for the current user's review read. */
const USER_REVIEW_TIMEOUT_MS = 3_000;

/** Fetch the current user's review for a specific book. */
export function useUserBookReview(isbn: string) {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();

  const query = useQuery<{ existing: BookReviewItem | null; relayReachable: boolean }>({
    queryKey: ['user-book-review', isbn, user?.pubkey],
    queryFn: async ({ signal }) => {
      if (!user) return { existing: null, relayReachable: true };

      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query([{
            kinds: [BOOKSTR_KINDS.BOOK_REVIEW],
            authors: [user.pubkey],
            '#d': [`isbn:${isbn}`],
            limit: 1,
          }], { signal: readSignal }),
        signal,
        USER_REVIEW_TIMEOUT_MS,
      );

      const validEvents = read.data.filter(validateBookReview);
      if (validEvents.length === 0) {
        return { existing: null, relayReachable: read.relayReachable };
      }

      const review = parseBookReview(validEvents[0]);
      return {
        existing: review ? { event: validEvents[0], review } : null,
        relayReachable: read.relayReachable,
      };
    },
    enabled: !!user && !!isbn,
  });

  return {
    ...query,
    /** The user's review, or null after a successful read that found none. */
    data: query.data?.existing,
    /**
     * False with no review means the relay read timed out, so "no existing
     * review" cannot be assumed — the review may exist.
     */
    relayReachable: query.data?.relayReachable,
  };
}

/** Publish or update a book review. */
export function usePublishReview() {
  const queryClient = useQueryClient();
  const { user } = useCurrentUser();
  const { mutateAsync: publishEvent } = useNostrPublish();
  const { isEnabled } = usePublishPreferences();

  return useMutation({
    mutationFn: async (review: BookReview) => {
      if (!user) throw new Error('User not logged in');
      if (!isEnabled('notes')) throw new Error('Notes publishing is disabled. Turn it on in Settings → Privacy & Publishing.');

      const tags: string[][] = [
        ['d', `isbn:${review.isbn}`],
        ['k', 'isbn'],
      ];

      if (review.rating !== undefined) {
        tags.push(['rating', review.rating.toString()]);
      }

      if (review.contentWarning) {
        tags.push(['content-warning', review.contentWarning]);
      }

      return publishEvent({
        kind: BOOKSTR_KINDS.BOOK_REVIEW,
        content: review.content,
        tags,
      });
    },
    onSuccess: (_, review) => {
      queryClient.invalidateQueries({ queryKey: ['book-reviews', review.isbn] });
      queryClient.invalidateQueries({ queryKey: ['user-book-review', review.isbn, user?.pubkey] });
      queryClient.invalidateQueries({ queryKey: ['book-feed'] });
    },
  });
}

/** Compute the average rating for a set of reviews. */
export function useBookRating(isbn: string) {
  const { data: reviews } = useBookReviews(isbn);

  const ratings = reviews
    ?.map(({ review }) => review.rating)
    .filter((rating): rating is number => rating !== undefined) ?? [];

  if (ratings.length === 0) {
    return { averageRating: null, totalRatings: 0 };
  }

  const sum = ratings.reduce((acc, r) => acc + r, 0);
  return {
    averageRating: sum / ratings.length,
    totalRatings: ratings.length,
  };
}
