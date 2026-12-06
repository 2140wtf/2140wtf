/**
 * Post detail read state: a failed read (relays unreachable) must not render
 * the "Event not found" copy, which claims the event does not exist.
 * A reachable empty read still renders the genuine not-found state.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { PostDetailPage } from './PostDetailPage';

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  isLoading: false,
  isError: false,
  isFetching: false,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useEvent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useEvent')>();
  const query = () => ({
    data: state.data,
    isLoading: state.isLoading,
    isError: state.isError,
    isFetching: state.isFetching,
    refetch: state.refetch,
  });
  return { ...actual, useEvent: query, useAddrEvent: query };
});

// The not-found view only needs the relay retry affordance; keep the pool inert.
vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () =>
      ({
        nostr: {
          relay: () => ({ query: () => Promise.resolve([]) }),
        },
      }) as unknown as ReturnType<typeof actual.useNostr>,
  };
});

const EVENT_ID = 'a'.repeat(64);

function renderPage() {
  return render(
    <TestApp>
      <PostDetailPage eventId={EVENT_ID} />
    </TestApp>,
  );
}

beforeEach(() => {
  state.data = undefined;
  state.isLoading = false;
  state.isError = false;
  state.isFetching = false;
  state.refetch = vi.fn();
});

describe('PostDetailPage read state', () => {
  it('reports an unreachable read without claiming the event is missing', async () => {
    state.isError = true;

    renderPage();

    expect(await screen.findByText("Couldn't load this event")).toBeInTheDocument();
    expect(screen.getByText(/couldn't reach the relays/i)).toBeInTheDocument();
    expect(screen.queryByText('Event not found')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the not-found copy for a reachable read that returned nothing', async () => {
    state.data = null;

    renderPage();

    expect(await screen.findByText('Event not found')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load this event")).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
