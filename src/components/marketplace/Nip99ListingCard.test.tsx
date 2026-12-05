import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { TestApp } from '@/test/TestApp';
import { Nip99ListingCard } from './Nip99ListingCard';
import type { Nip99Listing } from '@/lib/nip99';

const navigateMock = vi.fn();

const mocks = vi.hoisted(() => ({
  currentUser: null as { pubkey: string } | null,
  btcPrice: undefined as number | undefined,
  priceLoading: false,
}));

vi.mock('@/hooks/useBtcPrice', () => ({
  useBtcPrice: () => ({
    btcPrice: mocks.btcPrice,
    isLoading: mocks.priceLoading,
    isError: !mocks.priceLoading && mocks.btcPrice === undefined,
  }),
  useBtcPrices: () => ({ rates: {} }),
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: mocks.currentUser }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: { metadata: {} } }),
}));

vi.mock('@/hooks/useProfileUrl', () => ({
  useProfileUrl: () => '/p/seller',
}));

vi.mock('@/hooks/useMarkListingSold', () => ({
  useMarkListingSold: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('@/components/auth/LoginDialog', () => ({
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div data-testid="login-dialog">Login dialog</div> : null,
}));

vi.mock('@/components/CreateOrderDialog', () => ({
  CreateOrderDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="create-order-dialog">Create order dialog</div> : null,
}));

function makeFiatListing(): Nip99Listing {
  return { ...makeListing(), price: { value: 25, currency: 'usd' } };
}

function makeListing(): Nip99Listing {
  return {
    id: 'seller:product',
    eventId: 'event-id',
    pubkey: '0000000000000000000000000000000000000000000000000000000000000001',
    dTag: 'product',
    title: 'Test Product',
    summary: 'A test product',
    content: 'Detailed description',
    price: { value: 1000, currency: 'sats' },
    images: ['https://example.com/image.png'],
    categories: ['art'],
    paymentMethods: ['lightning'],
    status: 'active',
    shippingOptionRefs: [],
    createdAt: 0,
    event: {
      id: 'event-id',
      pubkey: '0000000000000000000000000000000000000000000000000000000000000001',
      kind: 30402,
      tags: [
        ['d', 'product'],
        ['title', 'Test Product'],
        ['price', '1000', 'sats'],
        ['t', 'art'],
        ['image', 'https://example.com/image.png'],
      ],
      content: 'Detailed description',
      created_at: 0,
      sig: 'sig',
    },
  };
}

function getCardButton(): HTMLElement {
  const buttons = screen.getAllByRole('button');
  const cardButton = buttons.find((b) => b.querySelector('img[alt="Test Product"]'));
  if (!cardButton) throw new Error('Card button not found');
  return cardButton;
}

describe('Nip99ListingCard', () => {
  beforeEach(() => {
    navigateMock.mockClear();
    mocks.currentUser = null;
    mocks.btcPrice = undefined;
    mocks.priceLoading = false;
  });

  it('shows Converting… only while the exchange-rate query is in flight', async () => {
    mocks.priceLoading = true;
    mocks.btcPrice = undefined;

    render(
      <TestApp>
        <Nip99ListingCard listing={makeFiatListing()} />
      </TestApp>,
    );

    expect(await screen.findByText('Test Product')).toBeInTheDocument();
    expect(screen.getByText('Converting…')).toBeInTheDocument();
    expect(screen.queryByText('rate unavailable')).not.toBeInTheDocument();
  });

  it('falls back to the listed fiat price when the rate query settles without a rate', async () => {
    mocks.priceLoading = false;
    mocks.btcPrice = undefined;

    render(
      <TestApp>
        <Nip99ListingCard listing={makeFiatListing()} />
      </TestApp>,
    );

    expect(await screen.findByText('Test Product')).toBeInTheDocument();
    // The listing price is still shown — never a permanent "Converting…".
    expect(screen.getAllByText('$25.00').length).toBeGreaterThan(0);
    expect(screen.getByText('rate unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Converting…')).not.toBeInTheDocument();
  });

  it('converts fiat to sats when the rate is available', async () => {
    mocks.priceLoading = false;
    mocks.btcPrice = 100_000;

    render(
      <TestApp>
        <Nip99ListingCard listing={makeFiatListing()} />
      </TestApp>,
    );

    expect(await screen.findByText('Test Product')).toBeInTheDocument();
    expect(screen.getByText('25,000 sats')).toBeInTheDocument();
    expect(screen.queryByText('rate unavailable')).not.toBeInTheDocument();
  });

  it('opens the login dialog when an anonymous user clicks Buy', async () => {
    render(
      <TestApp>
        <Nip99ListingCard listing={makeListing()} />
      </TestApp>,
    );

    await screen.findByText('Test Product');
    await act(async () => {
      fireEvent.click(getCardButton());
    });
    const buyButton = screen.getByRole('button', { name: /Buy/i });
    await act(async () => {
      fireEvent.click(buyButton);
    });

    expect(screen.getByTestId('login-dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('create-order-dialog')).not.toBeInTheDocument();
  });

  it('opens the buy dialog when a logged-in user clicks Buy', async () => {
    mocks.currentUser = { pubkey: '0000000000000000000000000000000000000000000000000000000000000002' };

    render(
      <TestApp>
        <Nip99ListingCard listing={makeListing()} />
      </TestApp>,
    );

    await screen.findByText('Test Product');
    await act(async () => {
      fireEvent.click(getCardButton());
    });
    const buyButton = screen.getByRole('button', { name: /Buy/i });
    await act(async () => {
      fireEvent.click(buyButton);
    });

    expect(screen.queryByTestId('login-dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('create-order-dialog')).toBeInTheDocument();
  });
});
