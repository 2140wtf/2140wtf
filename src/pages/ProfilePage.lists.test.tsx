import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';

import { FollowersListModal, ProfileBadgesTab } from './ProfilePage';

const nostrQuery = vi.hoisted(() => vi.fn());

vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () => ({ nostr: { query: nostrQuery } }),
  };
});

function renderWithQuery(ui: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{ui}</BrowserRouter>
    </QueryClientProvider>,
  );
}

function renderFollowers() {
  return renderWithQuery(
    <FollowersListModal
      pubkey={'b'.repeat(64)}
      open
      onOpenChange={() => {}}
      displayName="Alice"
    />,
  );
}

beforeEach(() => {
  nostrQuery.mockReset();
});

describe('FollowersListModal — failed reads are not reported as empty', () => {
  it('shows a retry state instead of "No followers found." when the read fails', async () => {
    nostrQuery.mockRejectedValue(new Error('relay refused the read'));

    renderFollowers();

    expect(await screen.findByText("Couldn't load followers.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText('No followers found.')).not.toBeInTheDocument();
  });

  it('recovers to the real empty state when retry succeeds with no followers', async () => {
    nostrQuery
      .mockRejectedValueOnce(new Error('relay refused the read'))
      .mockResolvedValueOnce([]);

    renderFollowers();

    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));

    expect(await screen.findByText('No followers found.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load followers.")).not.toBeInTheDocument();
  });

  it('still reports a genuinely empty answered read', async () => {
    nostrQuery.mockResolvedValue([]);

    renderFollowers();

    expect(await screen.findByText('No followers found.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load followers.")).not.toBeInTheDocument();
  });
});

describe('ProfileBadgesTab — failed reads are not reported as empty', () => {
  it('shows a retry state instead of "No badges yet" when the read fails', async () => {
    nostrQuery.mockRejectedValue(new Error('relay refused the read'));

    renderWithQuery(<ProfileBadgesTab pubkey={'b'.repeat(64)} displayName="Alice" />);

    expect(await screen.findByText("Couldn't load badges.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText('No badges yet')).not.toBeInTheDocument();
  });
});
