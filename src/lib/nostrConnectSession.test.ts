import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateNostrConnectParams } from '@nostrify/react/login';

import {
  clearPendingNostrConnect,
  loadPendingNostrConnect,
  markDialogNostrConnectActive,
  NOSTR_CONNECT_PENDING_TTL_MS,
  pendingNostrConnectStorageKey,
  registerBackgroundNostrConnectAbort,
  savePendingNostrConnect,
} from './nostrConnectSession';

const APP_ID = '2140';
const RELAYS = ['wss://relay.dreamith.to/', 'wss://relay.snort.social/'];

describe('pending nostrconnect session', () => {
  beforeEach(() => {
    localStorage.clear();
    registerBackgroundNostrConnectAbort(undefined);
  });

  it('round-trips a pending pairing with the same client key', () => {
    const params = generateNostrConnectParams(RELAYS);
    const createdAt = 1_700_000_000_000;

    savePendingNostrConnect(APP_ID, {
      params,
      name: '2140.wtf',
      callback: 'https://2140.wtf/remoteloginsuccess',
      opened: true,
      createdAt,
    });

    const loaded = loadPendingNostrConnect(APP_ID, createdAt + 1_000);
    expect(loaded).not.toBeNull();
    expect(loaded!.params.clientPubkey).toBe(params.clientPubkey);
    expect(loaded!.params.secret).toBe(params.secret);
    expect(loaded!.params.relays).toEqual(RELAYS);
    expect(Array.from(loaded!.params.clientSecretKey)).toEqual(Array.from(params.clientSecretKey));
    expect(loaded!.name).toBe('2140.wtf');
    expect(loaded!.callback).toBe('https://2140.wtf/remoteloginsuccess');
    expect(loaded!.opened).toBe(true);
    expect(loaded!.createdAt).toBe(createdAt);
  });

  it('drops and removes an expired pairing', () => {
    const params = generateNostrConnectParams(RELAYS);
    savePendingNostrConnect(APP_ID, {
      params,
      name: '2140.wtf',
      createdAt: 1_000,
    });

    expect(loadPendingNostrConnect(APP_ID, 1_000 + NOSTR_CONNECT_PENDING_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem(pendingNostrConnectStorageKey(APP_ID))).toBeNull();
  });

  it('rejects tampered storage instead of reusing a bad client identity', () => {
    const params = generateNostrConnectParams(RELAYS);
    savePendingNostrConnect(APP_ID, {
      params,
      name: '2140.wtf',
      createdAt: 1_000,
    });

    const key = pendingNostrConnectStorageKey(APP_ID);
    const stored = JSON.parse(localStorage.getItem(key)!);
    stored.clientSecretHex = '00'.repeat(32);
    localStorage.setItem(key, JSON.stringify(stored));

    expect(loadPendingNostrConnect(APP_ID, 2_000)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('clears explicitly', () => {
    const params = generateNostrConnectParams(RELAYS);
    savePendingNostrConnect(APP_ID, { params, createdAt: Date.now() });
    clearPendingNostrConnect(APP_ID);
    expect(loadPendingNostrConnect(APP_ID)).toBeNull();
  });
});

describe('dialog/resumer coordination', () => {
  beforeEach(() => {
    registerBackgroundNostrConnectAbort(undefined);
  });

  it('aborts a background resume when the dialog claims the listener slot', () => {
    const abort = vi.fn();
    registerBackgroundNostrConnectAbort(abort);

    const release = markDialogNostrConnectActive();
    expect(abort).toHaveBeenCalledOnce();
    release();
    // Releasing twice must not make the counter go negative.
    release();
  });
});
