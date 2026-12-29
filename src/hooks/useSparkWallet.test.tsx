import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSparkWallet } from './useSparkWallet';

const mocks = vi.hoisted(() => ({
  openSparkWallet: vi.fn(),
  unsubscribe: vi.fn(),
  cleanup: vi.fn(),
}));

vi.mock('@/lib/spark', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/spark')>();
  return { ...actual, openSparkWallet: mocks.openSparkWallet };
});

function makeRuntime() {
  return {
    getSparkAddress: vi.fn().mockResolvedValue('sparkrt1pgss9example'),
    getIdentityPublicKey: vi.fn().mockResolvedValue('c'.repeat(66)),
    getBalance: vi.fn().mockResolvedValue({ availableSats: 2500, ownedSats: 2500, incomingSats: 0 }),
    listTransfers: vi.fn().mockResolvedValue([]),
    getPrivacyEnabled: vi.fn().mockResolvedValue(false),
    setPrivacyEnabled: vi.fn().mockImplementation(async (enabled: boolean) => enabled),
    createLightningInvoice: vi.fn().mockResolvedValue({
      requestId: 'req1',
      encodedInvoice: 'lnbcrt1example',
      paymentHash: 'd'.repeat(64),
      amountSats: 100,
    }),
    getReceiveStatus: vi.fn().mockResolvedValue({ status: 'INVOICE_CREATED', completed: false }),
    sendSpark: vi.fn().mockResolvedValue({
      kind: 'spark',
      id: 't1',
      status: 'TRANSFER_STATUS_COMPLETED',
      amountSats: 100,
    }),
    payLightningInvoice: vi.fn().mockResolvedValue({
      kind: 'lightning',
      id: 'p1',
      status: 'LIGHTNING_PAYMENT_SUCCEEDED',
      amountSats: 50,
    }),
    onBalanceChange: vi.fn(() => mocks.unsubscribe),
    cleanup: mocks.cleanup,
  };
}

let runtime: ReturnType<typeof makeRuntime>;

beforeEach(() => {
  runtime = makeRuntime();
  mocks.openSparkWallet.mockReset();
  mocks.openSparkWallet.mockResolvedValue(runtime);
  mocks.unsubscribe.mockReset();
  mocks.cleanup.mockReset();
  mocks.cleanup.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useSparkWallet', () => {
  it('opens the wallet, exposes balance/address, forwards actions, and cleans up on unmount', async () => {
    const { result, unmount } = renderHook(() =>
      useSparkWallet({ mnemonic: 'test phrase', network: 'REGTEST' }),
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(mocks.openSparkWallet).toHaveBeenCalledWith({
      mnemonic: 'test phrase',
      network: 'REGTEST',
    });
    expect(result.current.address).toBe('sparkrt1pgss9example');
    expect(result.current.balance?.availableSats).toBe(2500);
    expect(result.current.privacyEnabled).toBe(false);

    await act(async () => {
      const confirmed = await result.current.setPrivacyMode(true);
      expect(confirmed).toBe(true);
    });
    expect(runtime.setPrivacyEnabled).toHaveBeenCalledWith(true);
    expect(result.current.privacyEnabled).toBe(true);

    await act(async () => {
      await result.current.createInvoice(100, 'coffee');
    });
    expect(runtime.createLightningInvoice).toHaveBeenCalledWith(100, 'coffee');

    await act(async () => {
      await result.current.payInvoice('lnbcrt1fixed', { maxFeeSats: 5 });
    });
    expect(runtime.payLightningInvoice).toHaveBeenCalledWith('lnbcrt1fixed', {
      maxFeeSats: 5,
    });

    await act(async () => {
      await result.current.payInvoice('lnbcrt1amountless', { amountSatsToSend: 50, maxFeeSats: 5 });
    });
    expect(runtime.payLightningInvoice).toHaveBeenCalledWith('lnbcrt1amountless', {
      amountSatsToSend: 50,
      maxFeeSats: 5,
    });

    unmount();
    expect(mocks.unsubscribe).toHaveBeenCalled();
    expect(mocks.cleanup).toHaveBeenCalled();
  });

  it('stays idle without a recovery phrase and exposes init errors', async () => {
    const idle = renderHook(() =>
      useSparkWallet({ mnemonic: null, network: 'MAINNET' }),
    );
    expect(idle.result.current.status).toBe('idle');
    expect(mocks.openSparkWallet).not.toHaveBeenCalled();
    idle.unmount();

    mocks.openSparkWallet.mockRejectedValueOnce(new Error('Invalid recovery phrase'));
    const failed = renderHook(() =>
      useSparkWallet({ mnemonic: 'test phrase', network: 'REGTEST' }),
    );
    await waitFor(() => expect(failed.result.current.status).toBe('error'));
    expect(failed.result.current.error).toBe('Invalid recovery phrase');
    failed.unmount();
  });

  it('retries transient operator transport failures and connects without surfacing an error', async () => {
    mocks.openSparkWallet
      .mockRejectedValueOnce(
        new Error(
          '/spark.SparkService/query_nodes UNKNOWN: Transport error: Failed to fetch [serverTraceId: abc, idPubKey: def clientEnv: js-spark-sdk]',
        ),
      )
      .mockResolvedValueOnce(runtime);

    const { result, unmount } = renderHook(() =>
      useSparkWallet({ mnemonic: 'test phrase', network: 'MAINNET' }),
    );

    await waitFor(() => expect(result.current.retrying).toBe(true), { timeout: 2000 });
    await waitFor(() => expect(result.current.status).toBe('ready'), { timeout: 4000 });
    expect(mocks.openSparkWallet).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(result.current.retrying).toBe(false);
    unmount();
  });

  it('turns private mode on automatically when autoEnablePrivacy is set and the wallet reports it off', async () => {
    const { result, unmount } = renderHook(() =>
      useSparkWallet({ mnemonic: 'test phrase', network: 'REGTEST', autoEnablePrivacy: true }),
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(runtime.setPrivacyEnabled).toHaveBeenCalledWith(true);
    expect(result.current.privacyEnabled).toBe(true);
    unmount();
  });

  it('keeps a connected wallet on screen when a background refresh hits a transient error', async () => {
    const { result, unmount } = renderHook(() =>
      useSparkWallet({ mnemonic: 'test phrase', network: 'REGTEST' }),
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    runtime.getBalance.mockRejectedValueOnce(
      new Error('/spark.SparkService/query_nodes UNKNOWN: Transport error: Failed to fetch'),
    );
    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.error).toBeNull();
    expect(result.current.balance?.availableSats).toBe(2500);
    unmount();
  });
});
