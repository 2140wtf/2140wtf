import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FeedEmptyState } from './FeedEmptyState';

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: { appId: 'test-app' } }),
}));

describe('FeedEmptyState', () => {
  it('renders only the message when no retry action is supplied', () => {
    render(<FeedEmptyState message="No videos found." />);

    expect(screen.getByText('No videos found.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('renders a retry action that calls onRetry', () => {
    const onRetry = vi.fn();
    render(<FeedEmptyState message="Something went wrong loading photos." onRetry={onRetry} />);

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('disables retry while a retry is in progress', () => {
    render(
      <FeedEmptyState
        message="Something went wrong loading events."
        onRetry={() => {}}
        isRetrying
      />,
    );

    expect(screen.getByRole('button', { name: /try again/i })).toBeDisabled();
  });

  it('prepends the offline hint when isOffline is set', () => {
    render(
      <FeedEmptyState
        message="Something went wrong loading books."
        onRetry={() => {}}
        isOffline
      />,
    );

    expect(screen.getByText(/you appear to be offline/i)).toBeInTheDocument();
  });
});
