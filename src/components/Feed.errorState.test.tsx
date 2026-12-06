import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TestApp } from '@/test/TestApp';
import { GeotagFeedContent, HashtagFeedContent } from './Feed';

// Every relay query fails, which is the state these components used to render
// as an honest-looking "No posts found" instead of a retryable error.
vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () =>
      ({
        nostr: {
          group: () => ({
            query: () => Promise.reject(new Error('relay unavailable')),
          }),
        },
      }) as unknown as ReturnType<typeof actual.useNostr>,
  };
});

describe('hashtag and geotag feed error states', () => {
  it('shows a retryable error for a failed hashtag feed', async () => {
    render(
      <TestApp>
        <HashtagFeedContent tag="art" />
      </TestApp>,
    );

    expect(
      await screen.findByText('Something went wrong loading posts with #art.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('shows a retryable error for a failed geotag feed', async () => {
    render(
      <TestApp>
        <GeotagFeedContent tag="u4pruyd" />
      </TestApp>,
    );

    expect(
      await screen.findByText('Something went wrong loading posts near u4pruyd.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
