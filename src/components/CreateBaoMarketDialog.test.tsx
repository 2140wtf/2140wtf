import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CreateBaoMarketDialog, FALLBACK_MARKET_CATEGORIES } from './CreateBaoMarketDialog';
import { isSelectableMarketCategory } from '@/lib/marketCategories';

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  toast: vi.fn(),
  categories: [] as Array<{ slug: string; label: string; count: number; active_count: number }>,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'user-pubkey', signer: {} } }),
}));

vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutateAsync: mocks.publish, isPending: false }),
}));

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));

vi.mock('@/hooks/useBaoPredictionMarkets', () => ({
  useBaoMarketCategories: () => ({ data: mocks.categories }),
}));

describe('CreateBaoMarketDialog categories', () => {
  beforeEach(() => {
    // Demo catalogue shape: `fundraiser` is the query alias for the
    // angor/fund silo and `bao-fund` has no picker chip at all.
    mocks.categories = [
      { slug: 'fundraiser', label: 'fundraiser', count: 10, active_count: 10 },
      { slug: 'bao-fund', label: 'bao-fund', count: 110, active_count: 110 },
      { slug: 'crypto', label: 'crypto', count: 4, active_count: 4 },
      { slug: 'btc-price', label: 'btc-price', count: 2, active_count: 2 },
    ];
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('defaults to the first live catalogue slug without publishing', () => {
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);

    const category = screen.getByRole('combobox', { name: 'Category' });
    expect(category).toHaveTextContent('crypto');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('falls back to slugs the live API serves when the catalogue is empty', () => {
    mocks.categories = [];
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);

    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('mining');
    expect(FALLBACK_MARKET_CATEGORIES.map((c) => c.value)).toEqual(['mining', 'crypto', 'btc-price', 'politics-us']);
  });

  it('offers mining when the live Public Testnet catalogue answers', () => {
    mocks.categories = [
      { slug: 'mining', label: 'mining', count: 42, active_count: 42 },
      { slug: 'zap2win', label: 'zap2win', count: 14, active_count: 14 },
      { slug: 'bao-fund', label: 'bao-fund', count: 5, active_count: 5 },
    ];
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('mining');
    expect(isSelectableMarketCategory('mining')).toBe(true);
    expect(isSelectableMarketCategory('zap2win')).toBe(true);
  });

  it('describes Public Testnet when that network is selected', () => {
    localStorage.setItem('bao:network:v1', 'testnet');
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);

    expect(screen.getByText(/Published as a kind-38000 event to the Public Testnet relay/)).toBeInTheDocument();
    expect(screen.getByText(/Public Testnet\)/)).toBeInTheDocument();
    expect(screen.queryByText(/signet demo/)).not.toBeInTheDocument();
  });

  it('keeps the signet-demo wording on the demo network', () => {
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);

    expect(screen.getByText(/signet demo/)).toBeInTheDocument();
    expect(screen.queryByText(/Public Testnet/)).not.toBeInTheDocument();
  });

  it('publishes an inclusive UTC end-of-day timestamp for the picked date', async () => {
    mocks.publish.mockResolvedValue({});
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'Will the end-of-day rule hold?' },
    });
    fireEvent.change(screen.getByLabelText('End date (inclusive, UTC)'), {
      target: { value: '2030-12-31' },
    });

    // The rule is visible before publication, not just enforced on submit.
    expect(screen.getByTestId('market-end-rule')).toHaveTextContent(
      'Dec 31, 2030, 23:59:59 UTC',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Publish market' }));

    await waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
    const tags = mocks.publish.mock.calls[0][0].tags as string[][];
    expect(tags).toContainEqual([
      'end',
      String(Math.floor(Date.UTC(2030, 11, 31, 23, 59, 59) / 1000)),
    ]);
  });

  it('refuses a past end date instead of publishing a closed market', () => {
    render(<CreateBaoMarketDialog open onOpenChange={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Question'), {
      target: { value: 'A past market' },
    });
    fireEvent.change(screen.getByLabelText('End date (inclusive, UTC)'), {
      target: { value: '2020-01-01' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Publish market' }));

    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'End date must be in the future' }),
    );
  });

  it('never treats the fundraiser alias or the fund silo as a creation choice', () => {
    expect(isSelectableMarketCategory('fundraiser')).toBe(false);
    expect(isSelectableMarketCategory('bao-fund')).toBe(false);
    expect(isSelectableMarketCategory('agentic')).toBe(false);
    expect(isSelectableMarketCategory('crypto')).toBe(true);
    expect(isSelectableMarketCategory(undefined)).toBe(false);
  });
});
