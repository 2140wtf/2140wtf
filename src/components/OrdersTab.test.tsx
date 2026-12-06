import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { OrdersTab } from './OrdersTab';
import type { GammaOrder } from '@/lib/gammaMarkets';

const BUYER = 'b'.repeat(64);
const MERCHANT = 'c'.repeat(64);

const state = vi.hoisted(() => ({
  orders: [] as GammaOrder[],
  isLoading: false,
  loadError: null as string | null,
  relayReachable: true,
  retry: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: BUYER } }),
}));

vi.mock('@/hooks/useGammaOrders', () => ({
  useGammaOrders: () => ({
    orders: state.orders,
    isLoading: state.isLoading,
    loadError: state.loadError,
    relayReachable: state.relayReachable,
    retry: state.retry,
  }),
}));

const ORDER: GammaOrder = {
  orderId: 'order-1',
  listingAddress: `30402:${MERCHANT}:test-listing`,
  buyerPubkey: BUYER,
  merchantPubkey: MERCHANT,
  amountSats: 21_000,
  items: [{ listingAddress: `30402:${MERCHANT}:test-listing`, quantity: 1 }],
  status: 'pending',
  messages: [],
  createdAt: 1_700_000_000,
  updatedAt: 1_700_000_000,
};

function renderTab() {
  return render(
    <TestApp>
      <OrdersTab pubkey={BUYER} />
    </TestApp>,
  );
}

beforeEach(() => {
  state.orders = [];
  state.isLoading = false;
  state.loadError = null;
  state.relayReachable = true;
  state.retry.mockReset();
});

describe('OrdersTab — failed inbox reads are not reported as empty', () => {
  it('shows a retry state instead of "No orders yet" when the inbox read fails', async () => {
    state.loadError = 'inbox read failed';

    renderTab();

    expect(await screen.findByText("Couldn't load orders.")).toBeInTheDocument();
    expect(screen.queryByText('No orders yet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.retry).toHaveBeenCalledTimes(1);
  });

  it('still shows "No orders yet" for a successful empty inbox', async () => {
    renderTab();

    expect(await screen.findByText('No orders yet')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load orders.")).not.toBeInTheDocument();
  });

  it('shows a retry state instead of "No orders yet" when no relay answered', async () => {
    state.relayReachable = false;

    renderTab();

    expect(
      await screen.findByText("Couldn't reach any relay, so orders didn't load."),
    ).toBeInTheDocument();
    expect(screen.queryByText('No orders yet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.retry).toHaveBeenCalledTimes(1);
  });

  it('keeps cached orders visible when the inbox read failed', async () => {
    state.loadError = 'inbox read failed';
    state.orders = [ORDER];

    renderTab();

    expect(await screen.findByText('test-listing')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load orders.")).not.toBeInTheDocument();
  });
});
