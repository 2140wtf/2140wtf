import type { ReactNode } from 'react';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MyTradesSection } from './MyTradesSection';
import { BaoExpressTrade } from './BaoExpressTrade';
import type { BaoMarket } from '@/lib/baoMarketParser';
import type { BaoPosition } from '@/lib/baoWalletApi';

const mocks = vi.hoisted(() => ({
  positions: {
    data: [] as BaoPosition[],
    isSuccess: true,
    isLoading: false,
    isError: false,
    isFetching: false,
  },
  fetchMarket: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));
vi.mock('@/hooks/useBaoPositions', () => ({
  useBaoPositions: () => mocks.positions,
}));
vi.mock('@/lib/baoMarketApi', () => ({
  fetchBaoMarketById: mocks.fetchMarket,
}));
vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('@/hooks/useBaoMarketIdentity', () => ({
  useBaoMarketIdentity: () => ({ available: false }),
}));

function market(partial: Partial<BaoMarket> = {}): BaoMarket {
  return {
    marketId: 'market-1',
    title: 'Will it happen?',
    description: '',
    category: 'crypto',
    state: 'active',
    type: 'binary',
    endTime: 0,
    createdAt: 1_700_000_000,
    poolModel: 'smj',
    outcomes: [
      { id: 'YES', label: 'YES', probability: 0.5 },
      { id: 'NO', label: 'NO', probability: 0.5 },
    ],
    creatorPubkey: 'a'.repeat(64),
    rawEvent: { id: 'e'.repeat(64), pubkey: 'a'.repeat(64), created_at: 1_700_000_000, kind: 38000, tags: [], content: '', sig: '' },
    ...partial,
  };
}

function position(partial: Partial<BaoPosition> = {}): BaoPosition {
  return {
    market_id: 'market-1',
    market_title: 'Will it happen?',
    outcome_id: 'opt0',
    pool_model: 'smj',
    size: 1_000,
    avg_price: 0.5,
    current_price: 0.5,
    realized_pnl: 0,
    unrealized_pnl: 0,
    updated_at: 1,
    ...partial,
  };
}

type OpenMarket = (
  market: BaoMarket | null,
  position: BaoPosition,
  outcomeLabel: string | null,
) => void;

function queryWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

function renderSection(onOpenMarket: OpenMarket = vi.fn()) {
  return render(<MyTradesSection onOpenMarket={onOpenMarket} />, { wrapper: queryWrapper() });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.positions.data = [];
});

describe('MyTradesSection outcome labels', () => {
  it('maps opt0/opt1 bets onto a YES/NO market by position, not by id guessing', async () => {
    mocks.fetchMarket.mockResolvedValue(market());
    mocks.positions.data = [
      position({ outcome_id: 'opt0' }),
      position({ outcome_id: 'opt1' }),
    ];

    renderSection();

    expect(await screen.findByRole('button', { name: /YES · 1,000 sats/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /NO · 1,000 sats/ })).toBeInTheDocument();
    expect(screen.queryByText(/opt0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/opt1/)).not.toBeInTheDocument();
    // Two positions in one market must not double-fetch the market.
    expect(mocks.fetchMarket).toHaveBeenCalledTimes(1);
  });

  it('renders a categorical market’s real labels instead of YES/NO', async () => {
    mocks.fetchMarket.mockResolvedValue(market({
      type: 'categorical',
      outcomes: [
        { id: 'opt0', label: 'Under 10%', probability: 0.4 },
        { id: 'opt1', label: '10%-20%', probability: 0.35 },
        { id: 'opt2', label: 'Over 20%', probability: 0.25 },
      ],
    }));
    mocks.positions.data = [
      position({ outcome_id: 'opt1', size: 2_140 }),
    ];

    renderSection();

    expect(await screen.findByRole('button', { name: /10%-20% · 2,140 sats/ })).toBeInTheDocument();
    expect(screen.queryByText(/YES/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NO/)).not.toBeInTheDocument();
  });

  it('labels an unresolved market’s positional id as Option N, never YES/NO', async () => {
    mocks.fetchMarket.mockRejectedValue(new Error('market not found'));
    mocks.positions.data = [position({ outcome_id: 'opt0' })];

    renderSection();

    expect(await screen.findByRole('button', { name: /Option 1 · 1,000 sats/ })).toBeInTheDocument();
    expect(screen.queryByText(/YES/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NO ·/)).not.toBeInTheDocument();
  });

  it('shows the raw id when it is not a positional option id', async () => {
    mocks.fetchMarket.mockResolvedValue(market());
    mocks.positions.data = [position({ outcome_id: 'mystery-side' })];

    renderSection();

    expect(await screen.findByRole('button', { name: /mystery-side · 1,000 sats/ })).toBeInTheDocument();
  });

  it('hands the resolved NO label to the trade dialog for an opt1 position', async () => {
    mocks.fetchMarket.mockResolvedValue(market());
    mocks.positions.data = [position({ outcome_id: 'opt1' })];
    const onOpenMarket = vi.fn();

    renderSection(onOpenMarket);
    fireEvent.click(await screen.findByRole('button', { name: /NO · 1,000 sats/ }));

    expect(onOpenMarket).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ outcome_id: 'opt1' }),
      'NO',
    );
  });

  it('passes null when the side cannot be resolved, so the dialog does not guess', async () => {
    mocks.fetchMarket.mockRejectedValue(new Error('market not found'));
    mocks.positions.data = [position({ outcome_id: 'opt1' })];
    const onOpenMarket = vi.fn();

    renderSection(onOpenMarket);
    fireEvent.click(await screen.findByRole('button', { name: /Option 2 · 1,000 sats/ }));

    expect(onOpenMarket).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ outcome_id: 'opt1' }),
      null,
    );
  });

  it('opens the trade dialog on NO for an opt1 position, never on the first YES side', async () => {
    mocks.fetchMarket.mockResolvedValue(market());
    mocks.positions.data = [position({ outcome_id: 'opt1' })];

    function Harness() {
      const [opened, setOpened] = useState<{ label: string | null } | null>(null);
      return (
        <>
          <MyTradesSection
            onOpenMarket={(_market, _position, outcomeLabel) => setOpened({ label: outcomeLabel })}
          />
          {opened && (
            // Outcomes deliberately list YES first: the old opt1 fallback
            // selected outcome #1 (YES), the opposite of the bet.
            <BaoExpressTrade market={market()} initialOutcomeLabel={opened.label} />
          )}
        </>
      );
    }

    render(<Harness />, { wrapper: queryWrapper() });
    fireEvent.click(await screen.findByRole('button', { name: /NO · 1,000 sats/ }));

    expect(await screen.findByText('Trading on: NO')).toBeInTheDocument();
    expect(screen.queryByText('Trading on: YES')).not.toBeInTheDocument();
  });
});
