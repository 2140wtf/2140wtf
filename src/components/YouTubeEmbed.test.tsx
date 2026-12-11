import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { YouTubeEmbed } from './YouTubeEmbed';

describe('YouTubeEmbed', () => {
  it('sends the page origin and a referrer so the player does not fail with error 153', () => {
    render(<YouTubeEmbed videoId="dQw4w9WgXcQ" />);

    fireEvent.click(screen.getByRole('button', { name: /play video/i }));

    const iframe = screen.getByTitle('YouTube video');
    const src = iframe.getAttribute('src') ?? '';
    expect(src).toContain(
      `origin=${encodeURIComponent(window.location.origin)}`,
    );
    expect(iframe.getAttribute('referrerpolicy')).toBe(
      'strict-origin-when-cross-origin',
    );
  });
});
