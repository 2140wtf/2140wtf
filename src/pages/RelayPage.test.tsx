import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import type { NostrEvent } from '@nostrify/nostrify';

import { TestApp } from '@/test/TestApp';
import { LayoutStore, LayoutStoreContext } from '@/contexts/LayoutContext';
import { RelayPage } from './RelayPage';

const mocks = vi.hoisted(() => ({
  relayQuery: vi.fn<(...args: unknown[]) => Promise<NostrEvent[]>>(),
  relayReachable: true,
}));

vi.mock('@/lib/relayQuery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/relayQuery')>();
  return {
    ...actual,
    queryWithReachability: async (
      run: Parameters<typeof actual.queryWithReachability>[0],
      parentSignal: AbortSignal | undefined,
      timeoutMs: number,
    ) => {
      const result = await actual.queryWithReachability(run, parentSignal, timeoutMs);
      return { ...result, relayReachable: mocks.relayReachable };
    },
  };
});

vi.mock('@/components/NoteCard', () => ({
  NoteCard: ({ event }: { event: { id: string } }) => (
    <div data-testid="note-card">{event.id}</div>
  ),
}));

vi.mock('@nostrify/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nostrify/react')>();
  return {
    ...actual,
    useNostr: () => ({
      nostr: {
        relay: () => ({ query: mocks.relayQuery }),
      },
    }),
  };
});

vi.mock('@/hooks/useRelayInfo', () => ({
  useRelayInfo: () => ({ data: undefined, isLoading: false, isError: false }),
}));

vi.mock('@/hooks/useMuteList', () => ({
  useMuteList: () => ({ muteItems: [] }),
}));

vi.mock('@/lib/extraKinds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/extraKinds')>();
  return {
    ...actual,
    getEnabledFeedKinds: () => [1],
  };
});

function renderPage() {
  window.history.pushState({}, '', '/r/wss://relay.example');
  return render(
    <LayoutStoreContext.Provider value={new LayoutStore()}>
      <TestApp>
        <Routes>
          <Route path="/r/*" element={<RelayPage />} />
        </Routes>
      </TestApp>
    </LayoutStoreContext.Provider>,
  );
}

beforeEach(() => {
  mocks.relayQuery.mockReset();
  mocks.relayReachable = true;
});

describe('RelayPage — failed reads are not reported as empty', () => {
  it('shows a retry state instead of "No events found" when the relay read fails', async () => {
    mocks.relayQuery.mockRejectedValue(new Error('relay refused the read'));

    renderPage();

    expect(await screen.findByText("Couldn't load events from this relay.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText('No events found on this relay.')).not.toBeInTheDocument();
  });

  it('recovers to the real empty state when retry succeeds with no events', async () => {
    mocks.relayQuery
      .mockRejectedValueOnce(new Error('relay refused the read'))
      .mockResolvedValueOnce([]);

    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /retry/i }));

    expect(await screen.findByText('No events found on this relay.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load events from this relay.")).not.toBeInTheDocument();
  });

  it('still reports a genuinely empty answered read', async () => {
    mocks.relayQuery.mockResolvedValue([]);

    renderPage();

    expect(await screen.findByText('No events found on this relay.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load events from this relay.")).not.toBeInTheDocument();
  });

  it('shows a retry state instead of "No events found" when the relay times out empty', async () => {
    mocks.relayReachable = false;
    mocks.relayQuery.mockResolvedValue([]);

    renderPage();

    expect(await screen.findByText("Couldn't reach this relay.")).toBeInTheDocument();
    expect(screen.queryByText('No events found on this relay.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(mocks.relayQuery).toHaveBeenCalledTimes(2);
  });

  it('keeps partial events visible when the relay timed out', async () => {
    mocks.relayReachable = false;
    mocks.relayQuery.mockResolvedValue([{
      id: 'a'.repeat(64),
      pubkey: 'b'.repeat(64),
      kind: 1,
      created_at: 1_700_000_000,
      content: 'partial',
      tags: [],
      sig: 'c'.repeat(128),
    }]);

    renderPage();

    expect(await screen.findByTestId('note-card')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't reach this relay.")).not.toBeInTheDocument();
  });
});
