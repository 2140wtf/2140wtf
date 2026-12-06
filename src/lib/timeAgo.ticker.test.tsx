import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNow } from './timeAgo';

function NowProbe({ id }: { id: string }) {
  const now = useNow(30_000);
  return <span data-testid={id}>{now}</span>;
}

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_700_000_000_000));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('re-renders every subscriber as the shared 30s clock ticks', () => {
    render(
      <>
        <NowProbe id="first" />
        <NowProbe id="second" />
      </>,
    );

    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    // Both probes read the same module-level snapshot: one interval feeds them.
    expect(screen.getByTestId('first')).toHaveTextContent('1700000030');
    expect(screen.getByTestId('second')).toHaveTextContent('1700000030');
  });

  it('clears the shared interval when the last subscriber unmounts', () => {
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const { unmount } = render(<NowProbe id="solo" />);

    unmount();

    expect(clearSpy).toHaveBeenCalled();
  });
});
