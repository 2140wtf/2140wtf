import { useCallback, useEffect, useRef, useState } from 'react';

import {
  friendlySparkError,
  openSparkWallet,
  type SparkBalance,
  type SparkLightningInvoice,
  type SparkNetwork,
  type SparkPaymentResult,
  type SparkReceiveStatus,
  type SparkTransferRow,
  type SparkWalletRuntime,
} from '@/lib/spark';

export type SparkWalletStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface UseSparkWalletOptions {
  /** Recovery phrase to open the wallet with. Null/empty makes the hook idle. */
  mnemonic: string | null;
  network: SparkNetwork;
  /** Gate initialization (e.g. signer lacks NIP-44 or user is logged out). */
  enabled?: boolean;
}

export interface UseSparkWalletResult {
  status: SparkWalletStatus;
  address: string | null;
  identityPubkey: string | null;
  balance: SparkBalance | null;
  transfers: SparkTransferRow[];
  error: string | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
  retry: () => void;
  createInvoice: (amountSats: number, memo?: string) => Promise<SparkLightningInvoice>;
  sendSpark: (receiverSparkAddress: string, amountSats: number) => Promise<SparkPaymentResult>;
  payInvoice: (
    invoice: string,
    options: { amountSatsToSend?: number; maxFeeSats: number },
  ) => Promise<SparkPaymentResult>;
  checkReceiveStatus: (requestId: string) => Promise<SparkReceiveStatus>;
}

/**
 * Owns the lifetime of a live Spark SDK wallet for the Spark tab. The runtime
 * is opened when a recovery phrase is available, listens for balance events,
 * and is always `cleanup()`'d on unmount, network switch, or phrase reset.
 */
export function useSparkWallet({
  mnemonic,
  network,
  enabled = true,
}: UseSparkWalletOptions): UseSparkWalletResult {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<SparkWalletStatus>('idle');
  const [address, setAddress] = useState<string | null>(null);
  const [identityPubkey, setIdentityPubkey] = useState<string | null>(null);
  const [balance, setBalance] = useState<SparkBalance | null>(null);
  const [transfers, setTransfers] = useState<SparkTransferRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const runtimeRef = useRef<SparkWalletRuntime | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    setRefreshing(true);
    try {
      const [nextBalance, nextTransfers] = await Promise.all([
        runtime.getBalance(),
        runtime.listTransfers(25),
      ]);
      setBalance(nextBalance);
      setTransfers(nextTransfers);
      setError(null);
    } catch (err) {
      setError(friendlySparkError(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !mnemonic) {
      setStatus('idle');
      setAddress(null);
      setIdentityPubkey(null);
      setBalance(null);
      setTransfers([]);
      setError(null);
      setRefreshing(false);
      return;
    }

    let cancelled = false;
    let runtime: SparkWalletRuntime | null = null;
    let unsubscribe: (() => void) | null = null;

    setStatus('loading');
    setError(null);
    setAddress(null);
    setIdentityPubkey(null);
    setBalance(null);
    setTransfers([]);

    void (async () => {
      try {
        const opened = await openSparkWallet({ mnemonic, network });
        if (cancelled) {
          await opened.cleanup().catch(() => {});
          return;
        }
        runtime = opened;
        runtimeRef.current = opened;
        unsubscribe = opened.onBalanceChange(() => {
          if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = setTimeout(() => {
            void refresh();
          }, 250);
        });

        const [nextAddress, nextIdentity, nextBalance, nextTransfers] = await Promise.all([
          opened.getSparkAddress(),
          opened.getIdentityPublicKey(),
          opened.getBalance(),
          opened.listTransfers(25),
        ]);
        if (cancelled) return;

        setAddress(nextAddress);
        setIdentityPubkey(nextIdentity);
        setBalance(nextBalance);
        setTransfers(nextTransfers);
        setStatus('ready');
      } catch (err) {
        if (cancelled) return;
        if (runtime) {
          await runtime.cleanup().catch(() => {});
          if (runtimeRef.current === runtime) runtimeRef.current = null;
        }
        setError(friendlySparkError(err));
        setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      unsubscribe?.();
      if (runtimeRef.current === runtime) runtimeRef.current = null;
      if (runtime) void runtime.cleanup().catch(() => {});
    };
  }, [attempt, enabled, mnemonic, network, refresh]);

  const requireRuntime = useCallback((): SparkWalletRuntime => {
    const runtime = runtimeRef.current;
    if (!runtime) throw new Error('Spark wallet is not ready yet.');
    return runtime;
  }, []);

  const createInvoice = useCallback(
    async (amountSats: number, memo?: string) => {
      const invoice = await requireRuntime().createLightningInvoice(amountSats, memo);
      void refresh();
      return invoice;
    },
    [refresh, requireRuntime],
  );

  const sendSpark = useCallback(
    async (receiverSparkAddress: string, amountSats: number) => {
      const result = await requireRuntime().sendSpark(receiverSparkAddress, amountSats);
      void refresh();
      return result;
    },
    [refresh, requireRuntime],
  );

  const payInvoice = useCallback(
    async (invoice: string, options: { amountSatsToSend?: number; maxFeeSats: number }) => {
      const result = await requireRuntime().payLightningInvoice(invoice, options);
      void refresh();
      return result;
    },
    [refresh, requireRuntime],
  );

  const checkReceiveStatus = useCallback(
    async (requestId: string) => {
      const result = await requireRuntime().getReceiveStatus(requestId);
      if (result.completed) void refresh();
      return result;
    },
    [refresh, requireRuntime],
  );

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    status,
    address,
    identityPubkey,
    balance,
    transfers,
    error,
    refreshing,
    refresh,
    retry,
    createInvoice,
    sendSpark,
    payInvoice,
    checkReceiveStatus,
  };
}
