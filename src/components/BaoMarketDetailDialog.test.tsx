import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BaoMarketDetailDialog } from './BaoMarketDetailDialog';
import type { BaoMarket } from '@/lib/baoMarketParser';

function renderDialog(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

vi.mock('@/components/BaoMarketChart', () => ({
  BaoMarketChart: () => <div data-testid="market-chart" />,
}));
vi.mock('@/components/BaoExpressTrade', () => ({
  BaoExpressTrade: () => <div data-testid="express-trade" />,
}));

function market(partial: Partial<BaoMarket> = {}): BaoMarket {
  return {
    marketId: 'market-1',
    title: 'Will it happen?',
    description: 'Resolution criteria',
    category: 'crypto',
    state: 'active',
    type: 'binary',
    endTime: 1_800_000_000,
    createdAt: 1_700_000_000,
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
});

describe('BaoMarketDetailDialog truthful odds', () => {
  it('does not present the API placeholder 0.5 as real odds', () => {
    renderDialog(
      <BaoMarketDetailDialog
        market={market({ oddsAvailable: false })}
        open
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByText('Live odds are unavailable for this market.')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('names the winning outcome on a resolved market', () => {
    renderDialog(
      <BaoMarketDetailDialog
        market={market({ state: 'resolved', resolution: 'opt1' })}
        open
        onOpenChange={vi.fn()}
      />,
    );

    const badge = screen.getByTestId('market-status-badge');
    expect(within(badge).getByText('Resolved: NO')).toBeInTheDocument();
  });

  it('renders an unknown creator instead of crashing when the API omits creator_pubkey', () => {
    // Public Testnet rows omit creator_pubkey; clicking Buy YES used to throw
    // "Cannot read properties of undefined (reading 'length')" here.
    renderDialog(
      <BaoMarketDetailDialog
        market={market({ creatorPubkey: undefined as unknown as string })}
        open
        onOpenChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});
