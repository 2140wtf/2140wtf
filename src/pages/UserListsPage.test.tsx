import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { UserListsPage } from './UserListsPage';

const PK = 'a'.repeat(64);

const state = vi.hoisted(() => ({
  isLoading: false,
  isError: false,
  relayReachable: true as boolean | undefined,
  lists: [] as unknown[],
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: PK } }),
}));

vi.mock('@/hooks/useUserLists', () => ({
  useUserLists: () => ({
    lists: state.lists,
    isLoading: state.isLoading,
    isError: state.isError,
    relayReachable: state.relayReachable,
    refetch: state.refetch,
    createList: { isPending: false, mutate: vi.fn() },
    deleteList: { mutate: vi.fn() },
  }),
}));

function renderPage() {
  return render(
    <TestApp>
      <UserListsPage />
    </TestApp>,
  );
}

beforeEach(() => {
  state.isLoading = false;
  state.isError = false;
  state.relayReachable = true;
  state.lists = [];
  state.refetch.mockReset();
});

describe('UserListsPage — failed reads are not reported as empty', () => {
  it('shows a retry state instead of "No lists yet" when the read fails', async () => {
    state.isError = true;

    renderPage();

    expect(await screen.findByText("Couldn't load your lists.")).toBeInTheDocument();
    expect(screen.queryByText(/No lists yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows "No lists yet" for a successful empty read', async () => {
    renderPage();

    expect(await screen.findByText(/No lists yet/)).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your lists.")).not.toBeInTheDocument();
  });

  it('keeps lists visible when a later read fails', async () => {
    state.isError = true;
    state.lists = [{ id: 'friends', title: 'Friends', pubkeys: [] }];

    renderPage();

    expect(await screen.findByText('Friends')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your lists.")).not.toBeInTheDocument();
  });

  it('shows a retry state instead of "No lists yet" when the read times out empty', async () => {
    state.relayReachable = false;

    renderPage();

    expect(await screen.findByText("Couldn't load your lists.")).toBeInTheDocument();
    expect(screen.queryByText(/No lists yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps partial lists visible when the read timed out', async () => {
    state.relayReachable = false;
    state.lists = [{ id: 'friends', title: 'Friends', pubkeys: [] }];

    renderPage();

    expect(await screen.findByText('Friends')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your lists.")).not.toBeInTheDocument();
  });
});
