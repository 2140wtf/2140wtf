import {
  NLogin,
  type NLoginType,
  type NostrConnectParams,
  type NostrConnectStatus,
} from '@nostrify/react/login';
import { NConnectSigner, NSchema as n, NSecSigner } from '@nostrify/nostrify';
import type { NPool, NostrEvent } from '@nostrify/nostrify';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { getPublicKey, nip19 } from 'nostr-tools';

import { anySignal, timeoutSignal } from '@/lib/abortSignal';
import { getStorageKey } from '@/lib/storageKey';

/**
 * How long a pending nostrconnect:// pairing stays reusable.
 *
 * A mobile browser can drop the tab (or reload it while switching to Amber),
 * so the client key/secret are persisted until the signer answers, the user
 * cancels, or this window expires. Reusing the same client pubkey avoids
 * generating a brand-new connection on every attempt.
 */
export const NOSTR_CONNECT_PENDING_TTL_MS = 15 * 60 * 1000;

/** Hard deadline for a single connection attempt. */
export const NOSTR_CONNECT_TIMEOUT_MS = 120_000;

/** Catch-up query timeout for relays that retain kind 24133 responses briefly. */
const CATCHUP_TIMEOUT_MS = 5_000;

export interface PendingNostrConnect {
  params: NostrConnectParams;
  /** Client display name included in the URI. */
  name?: string;
  /** Mobile return URL included in the URI. */
  callback?: string;
  /** Whether the user already launched the signer app for this session. */
  opened?: boolean;
  createdAt: number;
}

interface StoredPendingNostrConnect {
  v: 1;
  clientSecretHex: string;
  clientPubkey: string;
  secret: string;
  relays: string[];
  name?: string;
  callback?: string;
  opened?: boolean;
  createdAt: number;
}

const HEX_64 = /^[0-9a-f]{64}$/i;
const MAX_RAW_LENGTH = 8_192;
const MAX_RELAYS = 32;
const MAX_FIELD_LENGTH = 1_024;

function pendingStorageKey(appId: string): string {
  return getStorageKey(appId, 'nostr-connect-pending');
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function normalizeStringField(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_FIELD_LENGTH) return undefined;
  return value;
}

function validateRelays(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_RELAYS) return null;
  const relays: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length > MAX_FIELD_LENGTH) return null;
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') return null;
    relays.push(entry);
  }
  return [...new Set(relays)];
}

/** Persist a pending pairing so reloads and backgrounding keep the same client key. */
export function savePendingNostrConnect(appId: string, pending: PendingNostrConnect): void {
  const storage = getStorage();
  if (!storage) return;

  const { params } = pending;
  if (params.clientSecretKey.length !== 32) return;
  if (!HEX_64.test(params.clientPubkey)) return;
  const relays = validateRelays(params.relays);
  if (!relays) return;
  if (!params.secret || params.secret.length > MAX_FIELD_LENGTH) return;

  const stored: StoredPendingNostrConnect = {
    v: 1,
    clientSecretHex: bytesToHex(params.clientSecretKey),
    clientPubkey: params.clientPubkey,
    secret: params.secret,
    relays,
    ...(pending.name ? { name: pending.name } : {}),
    ...(pending.callback ? { callback: pending.callback } : {}),
    ...(pending.opened ? { opened: true } : {}),
    createdAt: pending.createdAt,
  };

  try {
    storage.setItem(pendingStorageKey(appId), JSON.stringify(stored));
  } catch {
    // Storage may be full or unavailable in private modes; the session still
    // works in memory while the dialog stays mounted.
  }
}

/** Load a still-valid pending pairing, discarding expired or malformed data. */
export function loadPendingNostrConnect(
  appId: string,
  now = Date.now(),
): PendingNostrConnect | null {
  const storage = getStorage();
  if (!storage) return null;

  let raw: string | null = null;
  try {
    raw = storage.getItem(pendingStorageKey(appId));
  } catch {
    return null;
  }
  if (!raw) return null;
  if (raw.length > MAX_RAW_LENGTH) {
    clearPendingNostrConnect(appId);
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredPendingNostrConnect>;
    if (!parsed || parsed.v !== 1) throw new Error('unsupported pending session');
    if (typeof parsed.createdAt !== 'number' || !Number.isFinite(parsed.createdAt)) {
      throw new Error('invalid timestamp');
    }
    if (now - parsed.createdAt > NOSTR_CONNECT_PENDING_TTL_MS || parsed.createdAt > now + 60_000) {
      clearPendingNostrConnect(appId);
      return null;
    }
    if (typeof parsed.clientSecretHex !== 'string' || !HEX_64.test(parsed.clientSecretHex)) {
      throw new Error('invalid client secret');
    }
    if (typeof parsed.clientPubkey !== 'string' || !HEX_64.test(parsed.clientPubkey)) {
      throw new Error('invalid client pubkey');
    }
    if (typeof parsed.secret !== 'string' || !parsed.secret || parsed.secret.length > MAX_FIELD_LENGTH) {
      throw new Error('invalid secret');
    }
    const relays = validateRelays(parsed.relays);
    if (!relays) throw new Error('invalid relays');

    const clientSecretKey = hexToBytes(parsed.clientSecretHex);
    if (getPublicKey(clientSecretKey) !== parsed.clientPubkey.toLowerCase()) {
      throw new Error('client key mismatch');
    }

    return {
      params: {
        clientSecretKey,
        clientPubkey: parsed.clientPubkey,
        secret: parsed.secret,
        relays,
      },
      name: normalizeStringField(parsed.name),
      callback: normalizeStringField(parsed.callback),
      opened: parsed.opened === true,
      createdAt: parsed.createdAt,
    };
  } catch {
    clearPendingNostrConnect(appId);
    return null;
  }
}

export function clearPendingNostrConnect(appId: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(pendingStorageKey(appId));
  } catch {
    // Ignore storage failures.
  }
}

/** Storage key for a pending pairing (used to react to cross-tab changes). */
export function pendingNostrConnectStorageKey(appId: string): string {
  return pendingStorageKey(appId);
}

// ─── Dialog/resumer coordination ────────────────────────────────────────────
//
// The login dialog and the app-wide resumer both want to listen for the same
// pending response. Only one should subscribe at a time; claiming the dialog
// slot also aborts an in-flight background resume attempt.

let activeDialogListeners = 0;
let abortBackgroundResume: (() => void) | undefined;

export function isDialogNostrConnectActive(): boolean {
  return activeDialogListeners > 0;
}

export function markDialogNostrConnectActive(): () => void {
  activeDialogListeners += 1;
  abortBackgroundResume?.();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeDialogListeners = Math.max(0, activeDialogListeners - 1);
  };
}

export function registerBackgroundNostrConnectAbort(abort: (() => void) | undefined): void {
  abortBackgroundResume = abort;
}

export interface ConnectNostrConnectOptions {
  signal?: AbortSignal;
  onStatus?: (status: NostrConnectStatus) => void;
  /**
   * Unix seconds when the pending pairing was created. When set, a one-shot
   * catch-up query looks for a kind 24133 response that landed while the page
   * was reloading or suspended; live subscription runs at the same time.
   */
  recoverSince?: number;
}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Client-initiated NIP-46 handshake with a small mobile-resilience upgrade:
 * the live subscription is paired with a catch-up query for relays that keep
 * recent kind 24133 responses, and all waits share one deadline.
 */
export async function connectNostrConnect(
  params: NostrConnectParams,
  pool: NPool,
  opts: ConnectNostrConnectOptions = {},
): Promise<NLoginType> {
  const clientSigner = new NSecSigner(params.clientSecretKey);
  const relayGroup = pool.group(params.relays);
  const inner = new AbortController();
  const deadline = timeoutSignal(NOSTR_CONNECT_TIMEOUT_MS);
  const signal = opts.signal
    ? anySignal([opts.signal, deadline, inner.signal])
    : anySignal([deadline, inner.signal]);
  const onStatus = opts.onStatus;
  onStatus?.('awaiting-connect');

  const toLogin = async (event: NostrEvent): Promise<NLoginType | null> => {
    let decrypted: string;
    try {
      decrypted = await clientSigner.nip44!.decrypt(event.pubkey, event.content);
    } catch {
      return null;
    }

    let response: { id: string; result: string; error?: string };
    try {
      // n.json() parses the decrypted JSON *string*; don't pre-parse it.
      response = n.json().pipe(n.connectResponse()).parse(decrypted);
    } catch {
      return null;
    }
    if (response.result !== params.secret && response.result !== 'ack') return null;

    onStatus?.('getting-public-key');
    const bunkerPubkey = event.pubkey;
    const signer = new NConnectSigner({
      relay: relayGroup,
      pubkey: bunkerPubkey,
      signer: clientSigner,
      timeout: 60_000,
    });
    const userPubkey = await abortable(signer.getPublicKey(), signal);
    return new NLogin('bunker', userPubkey, {
      bunkerPubkey,
      clientNsec: nip19.nsecEncode(params.clientSecretKey),
      relays: params.relays,
    });
  };

  const live = (async () => {
    for await (const msg of relayGroup.req(
      [{ kinds: [24133], '#p': [params.clientPubkey] }],
      { signal },
    )) {
      if (msg[0] === 'CLOSED') {
        throw new Error('Connection closed before remote signer responded');
      }
      if (msg[0] === 'EVENT') {
        const login = await toLogin(msg[2]);
        if (login) return login;
      }
    }
    throw new Error('Connection closed before remote signer responded');
  })();

  let recover: Promise<NLoginType> | undefined;
  if (opts.recoverSince !== undefined) {
    recover = (async () => {
      try {
        const events = await relayGroup.query(
          [
            {
              kinds: [24133],
              '#p': [params.clientPubkey],
              since: Math.max(0, Math.floor(opts.recoverSince!) - 30),
              limit: 50,
            },
          ],
          { signal: anySignal([signal, timeoutSignal(CATCHUP_TIMEOUT_MS)]) },
        );
        const sorted = [...events].sort((a, b) => a.created_at - b.created_at);
        for (const event of sorted) {
          const login = await toLogin(event);
          if (login) return login;
        }
      } catch {
        // Catch-up is best-effort; the live subscription below remains primary.
      }
      throw new Error('No stored signer response');
    })();
  }

  try {
    if (recover) {
      try {
        return await Promise.any([live, recover]);
      } catch {
        if (opts.signal?.aborted) throw abortError();
        if (deadline.aborted) throw new Error('Timed out waiting for your signer.');
        throw new Error('Connection closed before remote signer responded');
      }
    }
    return await live;
  } catch (error) {
    if (opts.signal?.aborted) throw abortError();
    if (deadline.aborted) throw new Error('Timed out waiting for your signer.');
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    inner.abort();
  }
}
