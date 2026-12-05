import { useEffect, useRef } from 'react';
import { useInView } from 'react-intersection-observer';

interface UseInfiniteScrollOptions {
  /** Whether there are more pages to fetch. */
  hasNextPage: boolean;
  /** Whether a page is currently being fetched. */
  isFetchingNextPage: boolean;
  /** Trigger fetching the next page. */
  fetchNextPage: () => void;
  /** Number of pages already loaded (used to auto-fetch page 2). */
  pageCount: number | undefined;
  /** Disable scrolling (useful when a non-feed tab is active). */
  enabled?: boolean;
  /**
   * Whether the last `fetchNextPage()` failed. TanStack Query leaves
   * `hasNextPage` true after a failed page fetch, so without this guard the
   * auto-fetch effect would retry forever. Recovery is explicit ("Try again").
   */
  isFetchNextPageError?: boolean;
  /** Whether the underlying infinite query is in an error state. */
  isError?: boolean;
}

/**
 * Encapsulates the infinite-scroll boilerplate shared by feed pages:
 *
 * 1. Auto-fetches page 2 as soon as page 1 arrives for smoother scrolling
 *    (once per page count — never in a retry loop).
 * 2. Sets up an IntersectionObserver that triggers `fetchNextPage` when the
 *    sentinel element scrolls into view.
 *
 * After a failed page fetch, both paths stop until the caller resets the
 * query (for example via an explicit "Try again" button) or `isError` clears.
 *
 * Returns `scrollRef` — attach it to a sentinel `<div>` near the bottom of
 * the list.
 */
export function useInfiniteScroll({
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  pageCount,
  enabled = true,
  isFetchNextPageError = false,
  isError = false,
}: UseInfiniteScrollOptions) {
  const failed = isFetchNextPageError || isError;
  // Tracks the page count we already auto-fetched from, so a failed request
  // (which leaves pageCount unchanged) cannot trigger the effect again.
  const autoFetchedFromRef = useRef<number | null>(null);

  // Auto-fetch page 2 as soon as page 1 arrives.
  useEffect(() => {
    if (pageCount !== 1) {
      autoFetchedFromRef.current = null;
      return;
    }
    if (!enabled || failed || !hasNextPage || isFetchingNextPage) return;
    if (autoFetchedFromRef.current === 1) return;
    autoFetchedFromRef.current = 1;
    fetchNextPage();
  }, [enabled, failed, hasNextPage, isFetchingNextPage, pageCount, fetchNextPage]);

  // Intersection observer for infinite scroll
  const { ref: scrollRef, inView } = useInView({
    threshold: 0,
    rootMargin: '400px',
  });

  useEffect(() => {
    if (!enabled || failed) return;
    if (inView && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [enabled, failed, inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  return { scrollRef };
}
