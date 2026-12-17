import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PredictionMarketsWidget } from './PredictionMarketsWidget';
import type { BaoMarket } from '@/lib/baoMarketParser';

const mocks = vi.hoisted(() => ({
  top: {
    data: [] as BaoMarket[],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    dataUpdatedAt: 0,
  },
}));

vi.mock('@/hooks/useBaoTopPredictionMarkets', () => ({
  useBaoTopPredictionMarkets: () => mocks.top,
}));
vi.mock('@/hooks/useBaoSmjOdds', () => ({
  useBaoSmjOdds: () => ({}),
  withSmjOdds: (market: BaoMarket) => market,
}));
vi.mock('@/components/BaoMarketDetailDialog', () => ({
  BaoMarketDetailDialog: () => null,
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
    poolModel: 'amm',
    oddsAvailable: true,
    // Deliberately reversed: the NO side comes first.
    outcomes: [
      { id: 'NO', label: 'NO', probability: 0.3 },
      { id: 'YES', label: 'YES', probability: 0.7 },
    ],
    creatorPubkey: 'a'.repeat(64),
    rawEvent: { id: 'e'.repeat(64), pubkey: 'a'.repeat(64), created_at: 1_700_000_000, kind: 38000, tags: [], content: '', sig: '' },
    ...partial,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.top.data = [];
  mocks.top.isError = false;
});

describe('PredictionMarketsWidget truthfulness', () => {
  it('maps YES/NO by label even when NO is the first outcome', () => {
    mocks.top.data = [market({ tradeCount: 1, totalVolumeSats: undefined })];
    render(
      <MemoryRouter>
        <PredictionMarketsWidget />
      </MemoryRouter>,
    );

    expect(screen.getByText('YES 70%')).toBeInTheDocument();
    expect(screen.getByText('NO 30%')).toBeInTheDocument();
  });

  it('uses singular "trade" and does not claim zero volume for unknown data', () => {
    mocks.top.data = [market({ tradeCount: 1, totalVolumeSats: undefined })];
    render(
      <MemoryRouter>
        <PredictionMarketsWidget />
      </MemoryRouter>,
    );

    expect(screen.getByText(/^1 trade$/)).toBeInTheDocument();
    expect(screen.queryByText('1 trades')).not.toBeInTheDocument();
    expect(screen.getByText('Volume unavailable')).toBeInTheDocument();
    expect(screen.queryByText('No volume yet')).not.toBeInTheDocument();
  });

  it('uses readable light-mode contrast for the category, YES side and secondary stats', () => {
    mocks.top.data = [market({ tradeCount: 1, totalVolumeSats: 1000 })];
    render(
      <MemoryRouter>
        <PredictionMarketsWidget />
      </MemoryRouter>,
    );

    // The user requested black/dark text instead of amber on the widget;
    // text-foreground is black in light mode and adapts in dark mode.
    expect(screen.getByText(/crypto/i).parentElement?.className).toContain('text-foreground');
    expect(screen.getByText('YES 70%').className).toContain('text-foreground');
    expect(screen.getByText('NO 30%').className).toContain('text-foreground/80');
    expect(screen.getByText(/sats vol/).parentElement?.className).toContain('text-foreground/80');
    expect(screen.getByText(/^1 trade$/).parentElement?.className).toContain('text-foreground/80');
  });

  it('shows a retry state instead of "No markets found" when the read failed', () => {
    mocks.top.data = [];
    mocks.top.isError = true;
    render(
      <MemoryRouter>
        <PredictionMarketsWidget />
      </MemoryRouter>,
    );

    expect(
      screen.getByText("Couldn't load prediction markets right now."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByText(/No markets found right now/)).not.toBeInTheDocument();
  });

  it('keeps "No markets found" for a successful empty read', () => {
    mocks.top.data = [];
    mocks.top.isError = false;
    render(
      <MemoryRouter>
        <PredictionMarketsWidget />
      </MemoryRouter>,
    );

    expect(screen.getByText(/No markets found right now/)).toBeInTheDocument();
  });
});
