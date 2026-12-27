import { memo, useCallback, useEffect, useMemo } from 'react';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppContext } from '@/hooks/useAppContext';
import { useCashuSeed } from '@/hooks/useCashuSeed';
import { useNip60Sync } from '@/hooks/useNip60Sync';
import { useNutzapReceiver } from '@/hooks/useNutzapReceiver';
import { useCashuWallet } from '@/hooks/useCashuWallet';
import {
  syncCashuState,
  restoreCashuState as fetchCashuBackup,
  type CashuBackupPayload,
} from '@/lib/cashu/cashuBackup';
import { usePublishPreferences } from '@/hooks/usePublishPreferences';
import { useToast } from '@/hooks/useToast';
import { devLog } from '@/lib/cashu/devLog';
import type { CashuWalletContextValue } from '@/contexts/CashuWalletContext';

/**
 * Heavy Cashu wallet runtime (seed loading, NIP-60 sync, Nutzap receiver).
 * Loaded lazily by CashuWalletProvider after first paint so plain feed
 * visitors do not parse/execute the cashu stack on startup.
 */
export const CashuWalletRuntime = memo(function CashuWalletRuntime({
  onChange,
}: {
  onChange: (value: CashuWalletContextValue) => void;
}) {
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const { toast } = useToast();
  const { isEnabled } = usePublishPreferences();
  const nip60Sync = useNip60Sync();

  const {
    seedPhrase,
    loading: seedLoading,
    error: seedError,
    available: seedAvailable,
    retry,
    regenerate,
  } = useCashuSeed();

  const relayUrls = useMemo(
    () =>
      (config.relayMetadata?.relays ?? [])
        .filter((r) => r.read !== false || r.write !== false)
        .map((r) => r.url)
        .filter((url): url is string => typeof url === 'string' && url.length > 0),
    [config.relayMetadata?.relays],
  );

  const backupCashuState = useCallback(
    (payload: CashuBackupPayload) => {
      if (!isEnabled('encryptedSettings')) {
        toast({
          title: 'Encrypted backups disabled',
          description:
            'Turn on “Encrypted settings” in Settings → Privacy & Publishing to back up your Cashu wallet.',
        });
        return Promise.resolve<string | null>(null);
      }
      if (!user) return Promise.resolve<string | null>(null);
      return syncCashuState(payload, user, relayUrls);
    },
    [user, relayUrls, isEnabled, toast],
  );

  const restoreCashuState = useCallback(
    () => (user ? fetchCashuBackup(user, relayUrls) : Promise.resolve(null)),
    [user, relayUrls],
  );

  const walletEnabled = !!user && !!seedPhrase && !!user.signer?.nip44;

  const wallet = useCashuWallet(seedPhrase, {
    backupCashuState,
    restoreCashuState,
    nip60Sync,
    enabled: walletEnabled,
    preferenceScope: user?.pubkey,
  });

  useNutzapReceiver(seedPhrase ?? '', wallet.allMints, wallet.receiveNutzap);

  const value = useMemo<CashuWalletContextValue>(
    () => ({
      ...wallet,
      seedLoading,
      seedError,
      seedAvailable,
      retrySeed: retry,
      regenerateSeed: regenerate,
      fetchBackup: restoreCashuState,
    }),
    [wallet, seedLoading, seedError, seedAvailable, retry, regenerate, restoreCashuState],
  );

  useEffect(() => {
    onChange(value);
  }, [onChange, value]);

  if (user && !user.signer?.nip44) {
    devLog.warn('Current signer does not support NIP-44; Cashu wallet disabled.');
  }

  return null;
});
