/**
 * Follow pack read state: a failed addr read (relays unreachable) must render
 * a retry state, not the "page doesn't exist" not-found page. A reachable read
 * that returned nothing keeps the genuine not-found page.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { nip19 } from 'nostr-tools';

import { TestApp } from '@/test/TestApp';
import { FollowPage } from './FollowPage';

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

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useFollowActions', () => ({
  useFollowList: () => ({ data: { pubkeys: [] } }),
  useFollowActions: () => ({
    follow: vi.fn(),
    unfollow: vi.fn(),
    followMany: vi.fn(),
    isFollowing: () => false,
  }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: undefined, isLoading: false }),
}));

vi.mock('@/hooks/useAuthors', () => ({
  useAuthors: () => ({ data: new Map(), isLoading: false }),
}));

vi.mock('@/hooks/useOnboarding', () => ({
  useOnboarding: () => ({ startSignup: vi.fn() }),
}));

const PUBKEY = 'b'.repeat(64);
const IDENTIFIER = 'my-pack';

function renderPage() {
  const naddr = nip19.naddrEncode({ kind: 39089, pubkey: PUBKEY, identifier: IDENTIFIER });
  window.history.pushState({}, '', `/follow/${naddr}`);
  return render(
    <TestApp>
      <Routes>
        <Route path="/follow/:npub" element={<FollowPage />} />
      </Routes>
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

describe('FollowPage follow-pack read state', () => {
  it('offers a retry instead of a not-found page when the read failed', async () => {
    state.isError = true;

    renderPage();

    expect(await screen.findByText("Couldn't load this follow pack.")).toBeInTheDocument();
    expect(screen.queryByText("This page doesn't exist.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows the not-found page when a relay answered without the pack', async () => {
    state.data = null;

    renderPage();

    expect(await screen.findByText("This page doesn't exist.")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load this follow pack.")).not.toBeInTheDocument();
  });
});
