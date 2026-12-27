import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { HomeEventNotice } from './HomeEventNotice';
import { HOME_EVENT_POST_PATH, isHomeEventActive } from '@/lib/homeEvent';

function renderNotice() {
  return render(
    <MemoryRouter>
      <HomeEventNotice />
    </MemoryRouter>,
  );
}

describe('HomeEventNotice', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('links home visitors to the anniversary post with the event details', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T12:00:00Z'));

    renderNotice();

    const link = screen.getByRole('link', { name: /2140\.wtf turns 3/i });
    expect(link).toHaveAttribute('href', HOME_EVENT_POST_PATH);
    expect(link).toHaveTextContent('Sat 2 Jan 2027 · 18:00–23:00');
    expect(link).toHaveTextContent('REINSTATE, East London');
    expect(link).toHaveTextContent('Free entry');
    expect(link).toHaveTextContent('Read the post');
  });

  it('hides the notice once the event has ended', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-03T00:00:00Z'));

    renderNotice();

    expect(screen.queryByRole('link', { name: /2140\.wtf turns 3/i })).not.toBeInTheDocument();
    expect(isHomeEventActive()).toBe(false);
  });
});
