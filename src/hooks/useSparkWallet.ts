import { useCallback, useEffect, useRef, useState } from 'react';

import {
  friendlySparkError,
  isTransientSparkError,
  openSparkWallet,
  type SparkBalance,
  type SparkLightningInvoice,
  type SparkNetwork,
  type SparkPaymentResult,
  type SparkReceiveStatus,
  type SparkTransferRow,
  type SparkWalletRuntime,
} from '@/lib/spark';

/** Backoff between automatic retries when Spark operators are briefly unreachable. */
export const SPARK_INIT_RETRY_DELAYS_MS = [1000, 2500, 5000] as const;
export const SPARK_REFRESH_RETRY_DELAY_MS = 3000;
const SPARK_REFRESH_MAX_RETRIES = 3;

export type SparkWalletStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface UseSparkWalletOptions {
  /** Recovery phrase to open the wallet with. Null/empty makes the hook idle. */
  mnemonic: string | null;
  network: SparkNetwork;
  /** Gate initialization (e.g. signer lacks NIP-44 or user is logged out). */
  enabled?: boolean;
  /** Turn Spark's wallet-query privacy mode on when opening a wallet that has it off. */
  autoEnablePrivacy?: boolean;
}

export interface UseSparkWalletResult {
  status: SparkWalletStatus;
  /** True while an automatic retry is waiting on a slow Spark network. */
  retrying: boolean;
  address: string | null;
  identityPubkey: string | null;
  balance: SparkBalance | null;
  transfers: SparkTransferRow[];
  /** Spark wallet privacy setting: hides Bitcoin balance/history from public queries. */
  privacyEnabled: boolean | null;
  privacyBusy: boolean;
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
  setPrivacyMode: (enabled: boolean) => Promise<boolean>;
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
  autoEnablePrivacy = false,
}: UseSparkWalletOptions): UseSparkWalletResult {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<SparkWalletStatus>('idle');
  const [retrying, setRetrying] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [identityPubkey, setIdentityPubkey] = useState<string | null>(null);
  const [balance, setBalance] = useState<SparkBalance | null>(null);
  const [transfers, setTransfers] = useState<SparkTransferRow[]>([]);
  const [privacyEnabled, setPrivacyEnabled] = useState<boolean | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const runtimeRef = useRef<SparkWalletRuntime | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshFailuresRef = useRef(0);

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
      refreshFailuresRef.current = 0;
      setError(null);
    } catch (err) {
      if (
        isTransientSparkError(err) &&
        refreshFailuresRef.current < SPARK_REFRESH_MAX_RETRIES
      ) {
        // Keep the connected wallet and existing balance on screen; a single
        // query_nodes blip during a background refresh is not a failure state.
        refreshFailuresRef.current += 1;
        if (refreshRetryRef.current) clearTimeout(refreshRetryRef.current);
        refreshRetryRef.current = setTimeout(() => {
          refreshRetryRef.current = null;
          void refresh();
        }, SPARK_REFRESH_RETRY_DELAY_MS);
      } else {
        setError(friendlySparkError(err));
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled || !mnemonic) {
      setStatus('idle');
      setRetrying(false);
      setAddress(null);
      setIdentityPubkey(null);
      setBalance(null);
      setTransfers([]);
      setPrivacyEnabled(null);
      setPrivacyBusy(false);
      setError(null);
      setRefreshing(false);
      return;
    }

    let cancelled = false;
    let runtime: SparkWalletRuntime | null = null;
    let unsubscribe: (() => void) | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let retryResolve: (() => void) | null = null;

    setStatus('loading');
    setRetrying(false);
    setError(null);
    setAddress(null);
    setIdentityPubkey(null);
    setBalance(null);
    setTransfers([]);
    setPrivacyEnabled(null);
    setPrivacyBusy(false);
    refreshFailuresRef.current = 0;

    const waitForRetry = (ms: number) =>
      new Promise<void>((resolve) => {
        retryResolve = resolve;
        retryTimeout = setTimeout(() => {
          retryTimeout = null;
          retryResolve = null;
          resolve();
        }, ms);
      });

    const releaseRuntime = async () => {
      unsubscribe?.();
      unsubscribe = null;
      if (runtime) {
        const active = runtime;
        runtime = null;
        if (runtimeRef.current === active) runtimeRef.current = null;
        await active.cleanup().catch(() => {});
      }
    };

    void (async () => {
      let lastError: unknown;

      for (let attemptIndex = 0; attemptIndex <= SPARK_INIT_RETRY_DELAYS_MS.length; attemptIndex += 1) {
        if (cancelled) return;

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

          const [nextAddress, nextIdentity, nextBalance, nextTransfers, nextPrivacy] =
            await Promise.all([
              opened.getSparkAddress(),
              opened.getIdentityPublicKey(),
              opened.getBalance(),
              opened.listTransfers(25),
              opened.getPrivacyEnabled().catch(() => null),
            ]);
          if (cancelled) return;

          let resolvedPrivacy = nextPrivacy;
          if (autoEnablePrivacy && nextPrivacy === false) {
            try {
              resolvedPrivacy = await opened.setPrivacyEnabled(true);
            } catch {
              // Never block wallet startup on the privacy-setting write; fall
              // back to the actual server state and let the toggle retry.
              resolvedPrivacy = await opened.getPrivacyEnabled().catch(() => nextPrivacy);
            }
            if (cancelled) return;
          }

          setAddress(nextAddress);
          setIdentityPubkey(nextIdentity);
          setBalance(nextBalance);
          setTransfers(nextTransfers);
          setPrivacyEnabled(resolvedPrivacy);
          setRetrying(false);
          setStatus('ready');
          return;
        } catch (err) {
          if (cancelled) return;
          lastError = err;
          await releaseRuntime();

          const canRetry =
            attemptIndex < SPARK_INIT_RETRY_DELAYS_MS.length &&
            isTransientSparkError(err);
          if (!canRetry) break;

          setRetrying(true);
          setStatus('loading');
          await waitForRetry(SPARK_INIT_RETRY_DELAYS_MS[attemptIndex]);
          if (cancelled) return;
        }
      }

      if (cancelled) return;
      setRetrying(false);
      setError(friendlySparkError(lastError));
      setStatus('error');
    })();

    return () => {
      cancelled = true;
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      if (refreshRetryRef.current) {
        clearTimeout(refreshRetryRef.current);
        refreshRetryRef.current = null;
      }
      if (retryTimeout) {
        clearTimeout(retryTimeout);
        retryTimeout = null;
      }
      retryResolve?.();
      void releaseRuntime();
    };
  }, [attempt, autoEnablePrivacy, enabled, mnemonic, network, refresh]);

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

  const setPrivacyMode = useCallback(
    async (enabled: boolean) => {
      const runtime = requireRuntime();
      setPrivacyBusy(true);
      try {
        const next = await runtime.setPrivacyEnabled(enabled);
        setPrivacyEnabled(next);
        return next;
      } catch (err) {
        throw new Error(friendlySparkError(err));
      } finally {
        setPrivacyBusy(false);
      }
    },
    [requireRuntime],
  );

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    status,
    retrying,
    address,
    identityPubkey,
    balance,
    transfers,
    privacyEnabled,
    privacyBusy,
    error,
    refreshing,
    refresh,
    retry,
    createInvoice,
    sendSpark,
    payInvoice,
    checkReceiveStatus,
    setPrivacyMode,
  };
}
