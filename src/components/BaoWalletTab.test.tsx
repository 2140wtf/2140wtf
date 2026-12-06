import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The wallet tab pulls in relay/API hooks and the custodial panels; stub them
// so the test exercises the Demo ↔ Testnet switch (and the balance-failure
// state) in isolation.
const walletBalances = vi.hoisted(() => ({
  current: {
    data: null as null | Record<string, number>,
    refetch: vi.fn(),
    isPending: false,
    isError: false,
    error: null as Error | null,
  },
}));

const cashuState = vi.hoisted(() => ({ totalBalance: 0 }));

vi.mock('@/hooks/useToast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useBaoWalletBalances', () => ({
  useBaoWalletBalances: () => walletBalances.current,
}));
vi.mock('@/hooks/useWallet', () => ({ useWallet: () => ({}) }));
vi.mock('@/hooks/useNWCContext', () => ({ useNWC: () => ({}) }));
vi.mock('@/hooks/useSearchProfiles', () => ({ useSearchProfiles: () => ({ data: [], isLoading: false }) }));
vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ prefs: {}, isEnabled: () => false, setEnabled: vi.fn(), setEnabledMany: vi.fn(), isLoading: false }),
}));
vi.mock('@/hooks/useUserSeckey', () => ({ useUserSeckey: () => undefined }));
vi.mock('@/baofund/wallet/rails/Testnet4WalletCard', () => ({
  Testnet4WalletCard: () => <div data-testid="testnet4-card" />,
}));
vi.mock('@/baofund/wallet/rails/LiquidTestnetWalletCard', () => ({
  LiquidTestnetWalletCard: () => <div data-testid="liquid-card" />,
}));
vi.mock('@/hooks/useBaoCashuWallet', () => ({
  useBaoCashuWallet: () => ({
    loading: false,
    totalBalance: cashuState.totalBalance,
    calculateAllBalances: vi.fn(),
    error: null,
    success: null,
    clearError: vi.fn(),
    clearSuccess: vi.fn(),
    allMints: [],
    transactions: [],
    mintUrl: null,
    setMintUrl: vi.fn(),
    claimApiCashu: vi.fn(),
    collectPendingApiCashu: vi.fn(),
    mintFromQuote: vi.fn(),
    receiveToken: vi.fn(),
    requestInvoice: vi.fn(),
    sendNutzap: vi.fn(),
    sendToken: vi.fn(),
    watchMintQuote: vi.fn(),
  }),
}));

import { BaoWalletTab } from './BaoWalletTab';

const user = { pubkey: 'a'.repeat(64), signer: {} as never };

describe('BaoWalletTab network toggle', () => {
  beforeEach(() => {
    walletBalances.current = {
      data: null,
      refetch: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    };
    cashuState.totalBalance = 0;
  });

  it('starts in the demo ledger and switches to the Testnet rails', async () => {
    render(<BaoWalletTab seedPhrase="" user={user} relayUrls={[]} />);

    // Demo mode: the custodial signet ledger is shown.
    expect(screen.getByText('₿AO testnet coins')).toBeInTheDocument();
    expect(screen.queryByTestId('testnet4-card')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Testnet' }));

    expect(await screen.findByTestId('testnet4-card')).toBeInTheDocument();
    expect(await screen.findByTestId('liquid-card')).toBeInTheDocument();
    expect(screen.queryByText('₿AO testnet coins')).not.toBeInTheDocument();
  });

  it('shows a failed bao.markets balance read as unavailable, never as 0 sats', async () => {
    walletBalances.current = {
      data: null,
      refetch: vi.fn(),
      isPending: false,
      isError: true,
      error: new Error('balance API offline'),
    };
    render(<BaoWalletTab seedPhrase="" user={user} relayUrls={[]} />);

    fireEvent.click(screen.getByRole('button', { name: /Liquid/ }));

    expect(await screen.findByText('balance unavailable')).toBeInTheDocument();
    expect(screen.getByText(/Couldn't read your bao.markets Liquid balance/i)).toBeInTheDocument();
    expect(screen.queryByText('0 demo sats on bao.markets')).not.toBeInTheDocument();
  });

  it('never presents the local Cashu balance as the combined total when the API fails', () => {
    cashuState.totalBalance = 4_200;
    const refetch = vi.fn();
    walletBalances.current = {
      data: null,
      refetch,
      isPending: false,
      isError: true,
      error: new Error('balance API offline'),
    };
    render(<BaoWalletTab seedPhrase="" user={user} relayUrls={[]} />);

    // The headline is unknown, not the local wallet's 4,200.
    expect(screen.getByTestId('wallet-combined-total')).toHaveTextContent('—');
    expect(screen.getByText('combined total unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/4,200 testnet sats/)).not.toBeInTheDocument();
    // Real local funds stay visible, explicitly in their own line.
    expect(screen.getByTestId('wallet-local-cashu')).toHaveTextContent('4,200');
    expect(screen.getByText(/not part of the bao.markets combined total/i)).toBeInTheDocument();
    expect(screen.getByText(/bao.markets balance unavailable/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry bao.markets balances/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('does not fall back to the local Cashu balance while the API is still loading', () => {
    cashuState.totalBalance = 4_200;
    walletBalances.current = {
      data: null,
      refetch: vi.fn(),
      isPending: true,
      isError: false,
      error: null,
    };
    render(<BaoWalletTab seedPhrase="" user={user} relayUrls={[]} />);

    expect(screen.getByTestId('wallet-combined-total')).toHaveTextContent('—');
    expect(screen.getByText(/loading combined total/i)).toBeInTheDocument();
    expect(screen.getByTestId('wallet-local-cashu')).toHaveTextContent('4,200');
  });

  it('uses the custodial total when the API balance is available', () => {
    cashuState.totalBalance = 4_200;
    walletBalances.current = {
      data: { lightning: 1_000, ecash: 0, cashu: 0, spark: 0, l1: 0, liquid: 0, ark: 0 },
      refetch: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
    };
    render(<BaoWalletTab seedPhrase="" user={user} relayUrls={[]} />);

    expect(screen.getByTestId('wallet-combined-total')).toHaveTextContent('1,000');
    expect(screen.queryByTestId('wallet-local-cashu')).not.toBeInTheDocument();
  });
});
