import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import { useInfiniteScroll } from './useInfiniteScroll';

interface Props {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  pageCount: number | undefined;
  isFetchNextPageError?: boolean;
  isError?: boolean;
  fetchNextPage: () => void;
}

function setup(initial: Partial<Props> = {}) {
  const fetchNextPage = vi.fn();
  const props: Props = {
    hasNextPage: true,
    isFetchingNextPage: false,
    pageCount: 1,
    fetchNextPage,
    ...initial,
  };
  const hook = renderHook((p: Props) => useInfiniteScroll(p), { initialProps: props });
  return { ...hook, fetchNextPage, props };
}

describe('useInfiniteScroll', () => {
  it('auto-fetches page 2 once per page count', () => {
    const { fetchNextPage, rerender, props } = setup();

    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    rerender({ ...props });
    rerender({ ...props });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('auto-fetches again after the page count resets', () => {
    const { fetchNextPage, rerender, props } = setup();

    rerender({ ...props, pageCount: 2 });
    rerender({ ...props, pageCount: 1 });
    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it('does not auto-fetch while a page is already loading', () => {
    const { fetchNextPage } = setup({ isFetchingNextPage: true });
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it('does not retry after a failed next-page fetch', () => {
    const { fetchNextPage, rerender, props } = setup({ isFetchNextPageError: true });

    expect(fetchNextPage).not.toHaveBeenCalled();
    rerender({ ...props, isFetchNextPageError: true });
    rerender({ ...props, isFetchNextPageError: true });
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it('does not auto-fetch while the query is in an error state', () => {
    const { fetchNextPage } = setup({ isError: true });
    expect(fetchNextPage).not.toHaveBeenCalled();
  });
});
