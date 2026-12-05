import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BaoExpressTrade } from './BaoExpressTrade';
import { resolveInitialOutcomeIndex } from '@/lib/baoOutcomeSelection';
import type { BaoMarket } from '@/lib/baoMarketParser';

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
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
    paymentRails: ['cashu'],
    outcomes: [
      { id: 'opt0', label: 'YES', probability: 0.5 },
      { id: 'opt1', label: 'NO', probability: 0.5 },
    ],
    creatorPubkey: 'a'.repeat(64),
    rawEvent: { id: 'e'.repeat(64), pubkey: 'a'.repeat(64), created_at: 1_700_000_000, kind: 38000, tags: [], content: '', sig: '' },
    ...partial,
  };
}

function renderTrade(initialOutcomeLabel?: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<BaoExpressTrade market={market()} initialOutcomeLabel={initialOutcomeLabel} />, { wrapper });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('resolveInitialOutcomeIndex', () => {
  const outcomes = market().outcomes;

  it('keeps the first-outcome default when there is no preference', () => {
    expect(resolveInitialOutcomeIndex(outcomes, undefined)).toBe(0);
  });

  it('never guesses when the caller explicitly could not resolve the side', () => {
    expect(resolveInitialOutcomeIndex(outcomes, null)).toBeNull();
    expect(resolveInitialOutcomeIndex(outcomes, '')).toBeNull();
  });

  it('matches by display label or outcome id', () => {
    expect(resolveInitialOutcomeIndex(outcomes, 'NO')).toBe(1);
    expect(resolveInitialOutcomeIndex(outcomes, 'opt1')).toBe(1);
  });

  it('returns no selection for an unknown label', () => {
    expect(resolveInitialOutcomeIndex(outcomes, 'mystery-side')).toBeNull();
  });
});

describe('BaoExpressTrade outcome preselection', () => {
  it('opens a NO/opt1 position on NO, not the first YES outcome', () => {
    renderTrade('NO');

    expect(screen.getByText('Trading on: NO')).toBeInTheDocument();
    expect(screen.queryByText('Trading on: YES')).not.toBeInTheDocument();
  });

  it('stays unselected when the side could not be resolved', () => {
    renderTrade(null);

    expect(screen.getByText('Pick an outcome')).toBeInTheDocument();
    expect(screen.queryByText(/Trading on:/)).not.toBeInTheDocument();
  });
});
