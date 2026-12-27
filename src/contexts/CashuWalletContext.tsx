import { createContext, useEffect, useState, type ComponentType } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import type { CashuWalletState, CashuWalletActions } from '@/hooks/useCashuWallet';
import type { CashuBackupPayload } from '@/lib/cashu/cashuBackup';

export interface CashuWalletContextValue extends CashuWalletState, CashuWalletActions {
  /** True while the encrypted BIP39 seed is being loaded or generated. */
  seedLoading: boolean;
  /** Error loading the seed, if any. */
  seedError: string | null;
  /** True when a seed phrase is available and the wallet can initialize. */
  seedAvailable: boolean;
  /** Retry loading/creating the seed (e.g. after signer unlock). */
  retrySeed: () => void;
  /** Wipe the stored seed and generate a new one. Destructive. */
  regenerateSeed: () => void;
  /** Fetch the NIP-60 encrypted backup payload from relays, if one exists. */
  fetchBackup: () => Promise<CashuBackupPayload | null>;
}

const CashuWalletContext = createContext<CashuWalletContextValue | null>(null);

type CashuWalletRuntimeComponent = ComponentType<{
  onChange: (value: CashuWalletContextValue) => void;
}>;

/** Safe read-only value rendered until the lazy wallet runtime mounts. */
function createPendingWalletValue(): CashuWalletContextValue {
  return {
    wallet: null,
    mintUrl: '',
    allMints: [],
    mintInfo: null,
    balances: {},
    totalBalance: 0,
    transactions: [],
    seedPhrase: '',
    isNewWallet: false,
    showSeedBackup: false,
    loading: false,
    error: '',
    success: '',
    backupStatus: 'idle',
    nip60Status: 'idle',
    lastBackupAt: null,
    nutzaps: [],
    seedLoading: false,
    seedError: null,
    seedAvailable: false,
    retrySeed: () => {},
    regenerateSeed: () => {},
    fetchBackup: async () => null,
    setMintUrl: () => {},
    addCustomMint: () => {},
    removeCustomMint: async () => ({ status: 'rejected' }),
    handleSeedBackupConfirm: async () => {},
    calculateAllBalances: async () => {},
    receiveToken: async () => 0,
    sendToken: async () => null,
    sendTokenToOutbox: async () => null,
    wasLastSendAmbiguous: () => false,
    sendLockedToken: async () => null,
    sendMultisigLockedToken: async () => null,
    receiveLockedToken: async () => 0,
    sweepWalletLockedToken: async () => 0,
    getWalletP2pkPubkey: () => null,
    requestInvoice: async () => null,
    requestBolt12Offer: async () => null,
    mintFromQuote: async () => false,
    watchMintQuote: async () => () => {},
    payInvoice: async () => ({ success: false, amount: 0 }),
    prepareMultiPathPayment: async () => null,
    executeMultiPathPayment: async () => ({ success: false, amount: 0 }),
    payBolt12: async () => ({ success: false, amount: 0 }),
    sendNutzap: async () => ({ status: 'failed' }),
    receiveNutzap: async () => {},
    checkMintQuote: async () => null,
    checkMeltQuote: async () => null,
    clearError: () => {},
    clearSuccess: () => {},
    restoreFromBackup: async () => {},
    recoverFromMints: async () => 0,
  };
}

/**
 * Global Cashu wallet provider.
 *
 * The heavy wallet runtime (seed derivation, NIP-60 sync, Nutzap receiver) is
 * code-split and mounted after the first paint / idle, except on wallet- and
 * payment-focused routes which load it immediately. Consumers always get a
 * safe context object; event handlers swap in the live value once mounted.
 *
 * Place this provider inside `NostrProvider`, `AppProvider`, and
 * `DmInboxProvider` so it can use Nostr, config, and NIP-17 DM context.
 */
export function CashuWalletProvider({ children }: { children: React.ReactNode }) {
  const { user } = useCurrentUser();
  const [Runtime, setRuntime] = useState<CashuWalletRuntimeComponent | null>(null);
  const [value, setValue] = useState<CashuWalletContextValue>(createPendingWalletValue);

  useEffect(() => {
    if (!user) {
      setValue(createPendingWalletValue());
      return;
    }
    if (Runtime) return;

    let cancelled = false;
    const load = () => {
      if (cancelled) return;
      import('./CashuWalletRuntime')
        .then((m) => {
          if (!cancelled) setRuntime(() => m.CashuWalletRuntime);
        })
        .catch((error) => {
          console.warn('Failed to load Cashu wallet runtime:', error);
        });
    };

    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    if (/^\/(?:wallet|bao|market|mints|pets\/battle)/.test(path)) {
      load();
      return () => { cancelled = true; };
    }

    let idleId: number | undefined;
    const timer = setTimeout(() => {
      if (cancelled) return;
      if ('requestIdleCallback' in window) {
        idleId = window.requestIdleCallback(load, { timeout: 2_500 });
      } else {
        load();
      }
    }, 600);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (idleId !== undefined && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [user, Runtime]);

  return (
    <CashuWalletContext.Provider value={value}>
      {Runtime && user && <Runtime key={user.pubkey} onChange={setValue} />}
      {children}
    </CashuWalletContext.Provider>
  );
}

export { CashuWalletContext };
