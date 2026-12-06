import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { MarketPage } from './MarketPage';

const state = vi.hoisted(() => ({
  online: true,
  refetchListings: vi.fn(),
  refetchAuctions: vi.fn(),
  listings: {
    listings: [] as unknown[],
    isLoading: false,
    error: null as string | null,
    relayUnreachable: false,
    refetch: vi.fn(),
  },
  auctions: {
    auctions: [] as unknown[],
    isLoading: false,
    error: null as string | null,
    relayUnreachable: false,
    refetch: vi.fn(),
  },
}));

vi.mock('@/hooks/useIsOnline', () => ({
  useIsOnline: () => state.online,
}));

vi.mock('@/hooks/useNip99Listings', () => ({
  useNip99Listings: () => ({
    ...state.listings,
    refetch: state.refetchListings,
  }),
}));

vi.mock('@/hooks/useAuctions', () => ({
  useAuctions: () => ({
    ...state.auctions,
    refetch: state.refetchAuctions,
  }),
}));

vi.mock('@/hooks/useBtcPrice', () => ({
  useBtcPrices: () => ({ rates: {} }),
  useBtcPrice: () => ({ btcPrice: undefined, isLoading: false, isError: true }),
}));

vi.mock('@/hooks/useAuthors', () => ({
  useAuthors: () => ({ data: new Map() }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock('@/hooks/useOnboarding', () => ({
  useOnboarding: () => ({ startSignup: vi.fn() }),
}));

vi.mock('@/components/marketplace/Nip99ListingCard', () => ({
  Nip99ListingCard: () => <div data-testid="listing-card" />,
}));

vi.mock('@/components/marketplace/AuctionCard', () => ({
  AuctionCard: () => <div data-testid="auction-card" />,
}));

vi.mock('@/components/marketplace/CreateAuctionDialog', () => ({
  CreateAuctionDialog: () => null,
}));

vi.mock('@/components/marketplace/ProductListingComposeDialog', () => ({
  ProductListingComposeDialog: () => null,
}));

vi.mock('@/components/auth/LoginDialog', () => ({
  default: () => null,
}));

function renderPage() {
  return render(
    <TestApp>
      <MarketPage />
    </TestApp>,
  );
}

async function openAuctions() {
  fireEvent.click(await screen.findByRole('button', { name: /auctions/i }));
}

describe('MarketPage empty vs unreachable states', () => {
  beforeEach(() => {
    state.online = true;
    state.refetchListings.mockReset();
    state.refetchAuctions.mockReset();
    state.listings = {
      listings: [],
      isLoading: false,
      error: null,
      relayUnreachable: false,
      refetch: state.refetchListings,
    };
    state.auctions = {
      auctions: [],
      isLoading: false,
      error: null,
      relayUnreachable: false,
      refetch: state.refetchAuctions,
    };
  });

  it('does not claim "no active listings" when no relay answered, and offers retry', async () => {
    state.listings.relayUnreachable = true;

    renderPage();

    expect(await screen.findByText(/Couldn't reach any relay, so listings didn't load/)).toBeInTheDocument();
    expect(screen.queryByText(/No active listings found/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetchListings).toHaveBeenCalledTimes(1);
  });

  it('shows the offline state instead of an empty shop', async () => {
    state.online = false;

    renderPage();

    expect(await screen.findByText(/You're offline/)).toBeInTheDocument();
    expect(screen.queryByText(/No active listings found/)).not.toBeInTheDocument();
  });

  it('still shows the genuine empty-shop message when relays answered', async () => {
    renderPage();

    expect(await screen.findByText(/No active listings found/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't reach any relay/)).not.toBeInTheDocument();
  });

  it('shows a listings error with retry instead of the empty state', async () => {
    state.listings.error = 'relay refused the read';

    renderPage();

    expect(await screen.findByText('relay refused the read')).toBeInTheDocument();
    expect(screen.queryByText(/No active listings found/)).not.toBeInTheDocument();
  });

  it('uses the auctions error instead of "No auctions yet"', async () => {
    state.auctions.error = 'auction relay failed';

    renderPage();
    await openAuctions();

    expect(await screen.findByText('auction relay failed')).toBeInTheDocument();
    expect(screen.queryByText(/No auctions yet/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetchAuctions).toHaveBeenCalledTimes(1);
  });

  it('does not claim "No auctions yet" when auctions settled without a relay answer', async () => {
    state.auctions.relayUnreachable = true;

    renderPage();
    await openAuctions();

    expect(await screen.findByText(/Couldn't reach any relay, so auctions didn't load/)).toBeInTheDocument();
    expect(screen.queryByText(/No auctions yet/)).not.toBeInTheDocument();
  });

  it('shows "No auctions yet" only for an answered empty auction feed', async () => {
    renderPage();
    await openAuctions();

    expect(await screen.findByText(/No auctions yet/)).toBeInTheDocument();
  });
});

describe('MarketPage — search only filters already-loaded listings', () => {
  beforeEach(() => {
    state.online = true;
    state.refetchListings.mockReset();
    state.refetchAuctions.mockReset();
    state.listings = {
      listings: [],
      isLoading: false,
      error: null,
      relayUnreachable: false,
      refetch: state.refetchListings,
    };
    state.auctions = {
      auctions: [],
      isLoading: false,
      error: null,
      relayUnreachable: false,
      refetch: state.refetchAuctions,
    };
  });

  it('labels the input as filtering the loaded listings', async () => {
    renderPage();

    expect(await screen.findByPlaceholderText('Filter loaded listings…')).toBeInTheDocument();
  });

  it('says "No loaded listings match" instead of implying the item does not exist', async () => {
    renderPage();

    fireEvent.change(await screen.findByPlaceholderText('Filter loaded listings…'), {
      target: { value: 'zzz-no-such-listing' },
    });

    expect(await screen.findByText(/No loaded listings match these filters/)).toBeInTheDocument();
    expect(screen.queryByText(/No active listings found/)).not.toBeInTheDocument();
  });

  it('keeps the genuine empty-shop copy when no filter is active', async () => {
    renderPage();

    expect(await screen.findByText(/No active listings found in the loaded feed/)).toBeInTheDocument();
  });
});
