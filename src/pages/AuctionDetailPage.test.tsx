import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import AuctionDetailPage from './AuctionDetailPage';
import type { AuctionBid, AuctionBidState, AuctionListing } from '@/lib/cashu/auction';

const mocks = vi.hoisted(() => ({
  bids: {
    bidState: { highest: null, sorted: [], byBidder: () => [], minNextBid: 5000 } as AuctionBidState,
    isLoading: false,
    isError: false,
    isSettled: true,
    isErrorDetail: undefined as unknown,
    refetch: vi.fn(),
  },
  addr: {
    data: null as unknown,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
}));

vi.mock('@/hooks/useAuctions', () => ({
  useAuctionBids: () => mocks.bids,
}));

vi.mock('@/hooks/useEvent', () => ({
  useAddrEvent: () => mocks.addr,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/components/marketplace/AuctionCard', () => ({
  AuctionCard: () => <div data-testid="auction-card" />,
}));

vi.mock('@/components/marketplace/AuctionBidDialog', () => ({
  AuctionBidDialog: () => null,
}));

const SELLER = 'a'.repeat(64);
const D_TAG = 'auction-1';

function auction(): AuctionListing {
  return {
    id: `${SELLER}:${D_TAG}`,
    eventId: 'e'.repeat(64),
    pubkey: SELLER,
    dTag: D_TAG,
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
      pubkey: SELLER,
      kind: 30402,
      tags: [
        ['d', D_TAG],
        ['auction', 'auction'],
        ['price', '5000'],
        ['close', String(Math.floor(Date.now() / 1000) + 86_400)],
        ['title', 'Test auction'],
      ],
      content: '',
      created_at: 1_700_000_000,
      sig: 'f'.repeat(128),
    },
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

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/market/auction/${SELLER}/${D_TAG}`]}>
      <Routes>
        <Route path="/market/auction/:sellerPubkey/:dTag" element={<AuctionDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AuctionDetailPage bid-read honesty', () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem('bao_auction_registry', JSON.stringify([auction()]));
    mocks.bids = {
      bidState: settledBids(),
      isLoading: false,
      isError: false,
      isSettled: true,
      isErrorDetail: undefined,
      refetch: vi.fn(),
    };
    mocks.addr = {
      data: null,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    };
  });

  it('shows "Bids unavailable — retry" instead of "No bids yet" on a failed read', async () => {
    mocks.bids.isError = true;
    mocks.bids.isSettled = false;

    renderPage();

    expect(await screen.findByText('Test auction')).toBeInTheDocument();
    expect(screen.getAllByText(/Bids unavailable/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No bids yet/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place sealed proxy bid/i })).toBeDisabled();

    const retryButtons = screen.getAllByRole('button', { name: /^Retry$/i });
    fireEvent.click(retryButtons[0]);
    expect(mocks.bids.refetch).toHaveBeenCalledTimes(1);
  });

  it('never labels a failed read as the starting bid', async () => {
    mocks.bids.isError = true;
    mocks.bids.isSettled = false;

    renderPage();

    expect(await screen.findByText('Test auction')).toBeInTheDocument();
    expect(screen.queryByText(/^Starting bid$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/5,000/)).not.toBeInTheDocument();
  });

  it('still shows "No bids yet" after a successful empty read', async () => {
    renderPage();

    expect(await screen.findByText('Test auction')).toBeInTheDocument();
    expect(screen.getByText(/No bids yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Place sealed proxy bid/i })).toBeEnabled();
  });
});

describe('AuctionDetailPage deep links', () => {
  beforeEach(() => {
    sessionStorage.clear();
    mocks.bids = {
      bidState: settledBids(),
      isLoading: false,
      isError: false,
      isSettled: true,
      isErrorDetail: undefined,
      refetch: vi.fn(),
    };
    mocks.addr = {
      data: null,
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    };
  });

  it('loads an auction from its address when there is no sessionStorage handoff', async () => {
    mocks.addr.data = auction().event;

    renderPage();

    expect(await screen.findByText('Test auction')).toBeInTheDocument();
    expect(screen.queryByText(/Auction not found/)).not.toBeInTheDocument();
  });

  it('shows a failed read instead of "Auction not found" when the relay read fails', async () => {
    mocks.addr.isError = true;

    renderPage();

    expect(await screen.findByText("Couldn't load this auction.")).toBeInTheDocument();
    expect(screen.queryByText(/Auction not found/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));
    expect(mocks.addr.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows "Auction not found" only after a successful empty read', async () => {
    renderPage();

    expect(await screen.findByText(/Auction not found/)).toBeInTheDocument();
  });
});
