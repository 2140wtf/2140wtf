import { useEffect, useRef } from 'react';

import { useAppContext } from '@/hooks/useAppContext';
import { useLoginActions } from '@/hooks/useLoginActions';
import { toast } from '@/hooks/useToast';
import {
  isDialogNostrConnectActive,
  loadPendingNostrConnect,
  pendingNostrConnectStorageKey,
  registerBackgroundNostrConnectAbort,
} from '@/lib/nostrConnectSession';

/**
 * Resume a pending nostrconnect:// pairing after a page reload or while the
 * login dialog is unmounted (e.g. the mobile browser discarded the original
 * tab while Amber was in the foreground).
 *
 * Reuses the persisted client key/secret so Amber sees the same connection
 * instead of a fresh one, and stays quiet when the login dialog itself is
 * already listening. Mounted once inside the NostrLoginProvider tree.
 */
export function RemoteLoginResumer() {
  const { config } = useAppContext();
  const login = useLoginActions();
  const loginRef = useRef(login);
  useEffect(() => {
    loginRef.current = login;
  }, [login]);

  const inFlightRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let cancelled = false;

    const abortAttempt = () => {
      const controller = inFlightRef.current;
      inFlightRef.current = null;
      controller?.abort();
    };
    registerBackgroundNostrConnectAbort(abortAttempt);

    const maybeResume = () => {
      if (cancelled || isDialogNostrConnectActive() || inFlightRef.current) return;
      const pending = loadPendingNostrConnect(config.appId);
      if (!pending) return;

      const controller = new AbortController();
      inFlightRef.current = controller;

      loginRef.current.nostrconnect(
        pending.params,
        controller.signal,
        undefined,
        { recoverSince: Math.floor(pending.createdAt / 1000) },
      ).then(() => {
        if (controller.signal.aborted) return;
        toast({ title: 'Signed in with saved signer connection' });
      }).catch((error) => {
        if (controller.signal.aborted) return;
        // Leave the pending session in place so a later foreground resume can
        // retry until its TTL expires.
        console.warn(
          'Pending remote signer login did not complete:',
          error instanceof Error ? error.message : String(error),
        );
      }).finally(() => {
        if (inFlightRef.current === controller) inFlightRef.current = null;
      });
    };

    maybeResume();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') maybeResume();
    };
    const onPageShow = () => {
      maybeResume();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === pendingNostrConnectStorageKey(config.appId) && event.newValue) {
        maybeResume();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      registerBackgroundNostrConnectAbort(undefined);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('storage', onStorage);
      abortAttempt();
    };
  }, [config.appId]);

  return null;
}
