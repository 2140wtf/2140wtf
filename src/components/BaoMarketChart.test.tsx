import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BaoMarketChart } from './BaoMarketChart';
import type { BaoMarket } from '@/lib/baoMarketParser';

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: { theme: 'dark' } }),
}));

const history = vi.hoisted(() => ({ data: {} as Record<string, unknown>, isLoading: false, error: null as Error | null }));
const smj = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));

vi.mock('@/hooks/useBaoMarketPriceHistory', () => ({
  useBaoMarketPriceHistory: () => history,
}));
vi.mock('@/hooks/useBaoSmjHistory', () => ({
  useBaoSmjHistory: () => ({ data: smj.data }),
}));

function market(partial: Partial<BaoMarket>): BaoMarket {
  return {
    marketId: 'market-1',
    title: 'Will it happen?',
    description: '',
    category: 'crypto',
    state: 'active',
    type: 'binary',
    endTime: 1_800_000_000,
    createdAt: 1_700_000_000,
    poolModel: 'smj',
    totalVolumeSats: 2_140,
    outcomes: [
      { id: 'opt0', label: 'YES', probability: 0.5 },
      { id: 'opt1', label: 'NO', probability: 0.5 },
    ],
    creatorPubkey: 'a'.repeat(64),
    rawEvent: { id: 'e'.repeat(64), pubkey: 'a'.repeat(64), created_at: 1_700_000_000, kind: 38000, tags: [], content: '', sig: '' },
    ...partial,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  history.data = {};
  history.isLoading = false;
  history.error = null;
  smj.data = {};
});

describe('BaoMarketChart truthful odds/history states', () => {
  it('never fabricates a 50/50 or synthetic trend when odds are unavailable', () => {
    render(<BaoMarketChart market={market({ oddsAvailable: false, totalVolumeSats: 59_648_365 })} />);

    expect(screen.getByText('Odds and trade history unavailable')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    expect(screen.queryByText('50%')).not.toBeInTheDocument();
    expect(screen.queryByText('Demo trend generated from the current pool — historical fills are not available for this market yet.')).not.toBeInTheDocument();
    expect(screen.queryByText(/\+\d+\.\d%/)).not.toBeInTheDocument();
  });

  it('shows the API price but no fake 0.0% movement when there is no history', () => {
    render(<BaoMarketChart market={market({ oddsAvailable: true, totalVolumeSats: 0 })} />);

    expect(screen.getByText('No trade history yet')).toBeInTheDocument();
    expect(screen.getAllByText('50%').length).toBeGreaterThan(0);
    expect(screen.queryByText(/\+0\.0%/)).not.toBeInTheDocument();
  });

  it('does not blank a real SMJ pool history when CLOB price history fails', () => {
    history.error = new Error('price history unavailable');
    smj.data = {
      yes: [{ time: 10, price: 0.6 }],
      no: [{ time: 10, price: 0.4 }],
    };
    render(<BaoMarketChart market={market({ oddsAvailable: true, totalVolumeSats: 0 })} />);

    expect(screen.queryByText('Could not load chart data.')).not.toBeInTheDocument();
    expect(screen.getByText('No trade history yet')).toBeInTheDocument();
  });
});
