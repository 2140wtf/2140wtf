import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

import { AuctionCard } from './AuctionCard';
import type { AuctionListing, AuctionBid, AuctionBidState } from '@/lib/cashu/auction';

const mocks = vi.hoisted(() => ({
  user: null as { pubkey: string } | null,
  toast: vi.fn(),
  bids: {
    bidState: { highest: null, sorted: [], byBidder: () => [], minNextBid: 5000 } as AuctionBidState,
    isLoading: false,
    isError: false,
    isSettled: true,
    isErrorDetail: undefined as unknown,
    refetch: vi.fn(),
  },
}));

vi.mock('@/hooks/useAuctions', () => ({
  useAuctionBids: () => mocks.bids,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: mocks.user }),
}));

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));

vi.mock('@/hooks/useOnboarding', () => ({
  useOnboarding: () => ({ startSignup: vi.fn() }),
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({
    config: { petsBattleEscrowServiceUrl: 'https://escrow.example' },
  }),
}));

vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock('@/hooks/useProxyBidding', () => ({
  useProxyBidding: vi.fn(),
}));

vi.mock('@/components/marketplace/AuctionBidDialog', () => ({
  AuctionBidDialog: ({ open }: { open: boolean }) => (open ? <div>bid dialog</div> : null),
}));

vi.mock('@/components/auth/LoginDialog', () => ({
  default: () => null,
}));

vi.mock('@/components/SafeImage', () => ({
  SafeImage: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

function auction(overrides: Partial<AuctionListing> = {}): AuctionListing {
  return {
    id: 'seller:auction-1',
    eventId: 'e'.repeat(64),
    pubkey: 'a'.repeat(64),
    dTag: 'auction-1',
    title: 'Test auction',
    summary: '',
    content: '',
    images: [],
    categories: ['auction'],
    status: 'active',
    createdAt: 1_700_000_000,
    startingSats: 5_000,
    closesAt: Math.floor(Date.now() / 1000) + 86_400,
    event: {
      id: 'e'.repeat(64),
      pubkey: 'a'.repeat(64),
      kind: 30402,
      tags: [['d', 'auction-1']],
      content: '',
      created_at: 1_700_000_000,
      sig: 'f'.repeat(128),
    },
    ...overrides,
  };
}

function settledBids(sorted: AuctionBid[] = []): AuctionBidState {
  const highest = sorted[0] ?? null;
  return {
    highest,
    sorted,
    byBidder: () => [],
    minNextBid: highest ? highest.amountSats + 1 : 5_000,
  };
}

describe('AuctionCard bid-read honesty', () => {
  beforeEach(() => {
    mocks.user = null;
    mocks.toast.mockReset();
    mocks.bids = {
      bidState: settledBids(),
      isLoading: false,
      isError: false,
      isSettled: true,
      isErrorDetail: undefined,
      refetch: vi.fn(),
    };
  });

  it('shows "Bids unavailable — retry" instead of the starting bid on a failed read', () => {
    mocks.bids.isError = true;
    mocks.bids.isSettled = false;

    render(<AuctionCard auction={auction()} />, { wrapper });

    expect(screen.getByRole('button', { name: /Bids unavailable — retry/i })).toBeInTheDocument();
    expect(screen.queryByText(/starting bid/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/5,000 sats/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Bids unavailable — retry/i }));
    expect(mocks.bids.refetch).toHaveBeenCalledTimes(1);
  });

  it('disables bidding while the bid read has failed', () => {
    mocks.bids.isError = true;
    mocks.bids.isSettled = false;

    render(<AuctionCard auction={auction()} />, { wrapper });

    expect(screen.getByRole('button', { name: /Place bid/i })).toBeDisabled();
  });

  it('does not tell a seller a closed auction had no bids when the read failed', () => {
    mocks.user = { pubkey: 'a'.repeat(64) };
    mocks.bids.isError = true;
    mocks.bids.isSettled = false;

    render(<AuctionCard auction={auction({ closesAt: Math.floor(Date.now() / 1000) - 60 })} />, { wrapper });

    expect(screen.queryByText(/Closed with no bids/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Settle:/i })).not.toBeInTheDocument();
  });

  it('disables close-now for a seller when the bid read has failed', () => {
    mocks.user = { pubkey: 'a'.repeat(64) };
    mocks.bids.isError = true;
    mocks.bids.isSettled = false;

    render(<AuctionCard auction={auction()} />, { wrapper });

    expect(screen.getByRole('button', { name: /Close auction now/i })).toBeDisabled();
  });

  it('shows the starting bid for a genuinely empty, successfully-read history', () => {
    render(<AuctionCard auction={auction()} />, { wrapper });

    expect(screen.getByText(/5,000 sats/)).toBeInTheDocument();
    expect(screen.getByText(/starting bid/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place bid/i })).toBeEnabled();
  });

  it('still reports "Closed with no bids" after a successful empty read', () => {
    mocks.user = { pubkey: 'a'.repeat(64) };

    render(<AuctionCard auction={auction({ closesAt: Math.floor(Date.now() / 1000) - 60 })} />, { wrapper });

    expect(screen.getByText(/Closed with no bids/)).toBeInTheDocument();
  });
});
