import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SparkWalletTab } from './SparkWalletTab';

const storage = vi.hoisted(() => ({
  phrase: null as string | null,
  ready: true,
  setPhrase: vi.fn(),
}));

const sparkLib = vi.hoisted(() => ({
  generateSparkMnemonic: vi.fn(),
}));

const wallet = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));

const hook = vi.hoisted(() => ({
  options: null as null | Record<string, unknown>,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({
    user: {
      pubkey: 'a'.repeat(64),
      signer: {
        nip44: { encrypt: vi.fn(), decrypt: vi.fn() },
      },
    },
  }),
}));

vi.mock('@/hooks/useEncryptedSecureLocalStorage', () => ({
  useEncryptedSecureLocalStorage: () => [storage.phrase, storage.setPhrase, storage.ready],
}));

vi.mock('@/hooks/useSparkWallet', () => ({
  useSparkWallet: (options: Record<string, unknown>) => {
    hook.options = options;
    return wallet.current;
  },
}));

vi.mock('@/lib/spark', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/spark')>();
  return { ...actual, generateSparkMnemonic: sparkLib.generateSparkMnemonic };
});

function readyWallet() {
  return {
    status: 'ready',
    address: 'spark1pgss9exampleaddress',
    identityPubkey: 'b'.repeat(66),
    balance: { availableSats: 12345, ownedSats: 12345, incomingSats: 0 },
    transfers: [
      {
        id: 't1',
        direction: 'incoming',
        amountSats: 500,
        status: 'TRANSFER_STATUS_COMPLETED',
        kind: 'Spark receive',
        createdAt: 1_700_000_000_000,
      },
    ],
    privacyEnabled: false,
    privacyBusy: false,
    retrying: false,
    error: null,
    refreshing: false,
    refresh: vi.fn(),
    retry: vi.fn(),
    createInvoice: vi.fn(),
    sendSpark: vi.fn(),
    payInvoice: vi.fn(),
    checkReceiveStatus: vi.fn(),
    setPrivacyMode: vi.fn().mockResolvedValue(true),
  };
}

function renderTab() {
  return render(<SparkWalletTab />);
}

beforeEach(() => {
  localStorage.clear();
  storage.phrase = null;
  storage.ready = true;
  storage.setPhrase.mockReset();
  sparkLib.generateSparkMnemonic.mockReset();
  wallet.current = readyWallet();
  hook.options = null;
});

describe('SparkWalletTab', () => {
  it('creates a new Spark wallet and stores the generated recovery phrase', async () => {
    wallet.current = {
      ...readyWallet(),
      status: 'idle',
    };
    sparkLib.generateSparkMnemonic.mockResolvedValue('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu');

    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /Create Spark wallet/i }));

    await waitFor(() => expect(storage.setPhrase).toHaveBeenCalledTimes(1));
    expect(sparkLib.generateSparkMnemonic).toHaveBeenCalledTimes(1);
    expect(storage.setPhrase).toHaveBeenCalledWith(
      'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu',
    );
  });

  it('restores an existing wallet from a 12-word recovery phrase', () => {
    wallet.current = { ...readyWallet(), status: 'idle' };

    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /Restore existing wallet/i }));
    const input = screen.getByLabelText('Recovery phrase');
    const phrase = Array.from({ length: 12 }, () => 'word').join(' ');
    fireEvent.change(input, { target: { value: phrase } });
    fireEvent.click(screen.getByRole('button', { name: /^Restore wallet$/i }));

    expect(storage.setPhrase).toHaveBeenCalledWith(phrase);
  });

  it('shows the connected wallet balance, address and activity', async () => {
    storage.phrase = 'stored test phrase';
    wallet.current = readyWallet();

    renderTab();

    expect(hook.options?.autoEnablePrivacy).toBe(true);
    expect(screen.getByText('12,345')).toBeInTheDocument();
    expect(screen.getAllByText('spark1pgss9exampleaddress').length).toBeGreaterThan(0);
    expect(screen.getByText('Private mode')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create Lightning invoice/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(wallet.current?.setPrivacyMode).toHaveBeenCalledWith(true));

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Activity' }));
    expect(screen.getByText('Spark receive')).toBeInTheDocument();
    expect(screen.getByText('+500 sats')).toBeInTheDocument();
  });

  it('validates a Spark send before opening the confirmation dialog', () => {
    storage.phrase = 'stored test phrase';
    wallet.current = readyWallet();

    renderTab();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Send' }));

    fireEvent.change(screen.getByLabelText('Destination'), {
      target: { value: 'spark1pgss9exampledestination' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Review send/i }));
    expect(screen.getByText(/positive whole-sat amount/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Amount \(sats\)/i), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: /Review send/i }));
    expect(screen.getByText(/Confirm Spark transfer/i)).toBeInTheDocument();
    expect(wallet.current?.sendSpark).not.toHaveBeenCalled();
  });

  it('remembers an explicit private-mode opt-out and stops auto-enabling it', async () => {
    storage.phrase = 'stored test phrase';
    const setPrivacyMode = vi.fn().mockResolvedValue(false);
    wallet.current = { ...readyWallet(), privacyEnabled: true, setPrivacyMode };

    renderTab();
    expect(hook.options?.autoEnablePrivacy).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));

    await waitFor(() => expect(setPrivacyMode).toHaveBeenCalledWith(false));
    await waitFor(() =>
      expect(localStorage.getItem(`spark-private-optout:${'a'.repeat(64)}:MAINNET`)).toBe('true'),
    );
    expect(hook.options?.autoEnablePrivacy).toBe(false);
  });
});
