/**
 * Client verifier for the host's read-only Court audit-chain API
 * (`GET /v1/court/audit-chain`, bao.markets).
 *
 * Relays carry only the signed kind-31337 head anchor; the host exposes the
 * full kind-39009 chain through this paginated read-only endpoint. The client
 * walks every page from genesis to head and verifies:
 *
 *   1. hash linkage / linkage metadata (always): sequence 1..N, genesis prev
 *      = 64 zeros, `previousHash` = prior `eventId`, signer pinned, timestamps
 *      non-decreasing, final entry == head, chain id matches the network;
 *   2. each kind-39009 signature/tags when `eventsIncluded` is true (the host
 *      sets BAO_COURT_AUDIT_PUBLIC_EVENTS=1 and returns the signed event).
 *
 * Pure validation + fetch only; no signing, no writes. A failed fetch or a
 * malformed response throws — it is never reported as an empty chain.
 */
import type { NostrEvent } from '@nostrify/nostrify';

import { baoNetworkEndpoints } from '@/lib/baoNetwork';
import {
  verifyCourtAuditEvent,
  type CourtAuditErrorCode,
  type CourtAuditRecord,
} from '@/baofund/court-core/courtAudit';
import {
  deriveCourtAuditChainId,
  type CourtAuditNetwork,
} from './courtAuditAnchor';

/** Page size to request; the host caps at 1000 (34 requests for a ~34k chain). */
export const COURT_AUDIT_API_PAGE_LIMIT = 1000;
/** Upper bound on pages walked for one verification (1,000,000 entries). */
export const COURT_AUDIT_API_MAX_PAGES = 1000;
/** Keep the latest actions for display; full verification is not truncated. */
export const HOST_AUDIT_ACTION_CAP = 5;

const HEX_32 = /^[0-9a-f]{64}$/;
const GENESIS_HASH = '0'.repeat(64);

export interface CourtAuditHostAction {
  readonly sequence: number;
  readonly action: string;
  readonly subject: string;
  readonly eventId: string;
  readonly timestamp: number;
  readonly chainId: string;
}

export interface CourtAuditHostVerification {
  readonly chainId: string;
  readonly network: CourtAuditNetwork;
  readonly length: number;
  readonly head: { readonly sequence: number; readonly eventId: string } | null;
  /** True when the host returned signed event bodies and we checked them. */
  readonly eventsIncluded: boolean;
  /** True only when every entry's Nostr signature/tags passed verification. */
  readonly signaturesVerified: boolean;
  /** Latest few entries (oldest first), for display only. */
  readonly latestActions: readonly CourtAuditHostAction[];
  readonly pages: number;
}

export interface VerifyCourtAuditChainFromHostInput {
  readonly network: CourtAuditNetwork;
  /** Pinned auditor pubkeys (lowercase/uppercase 64-hex); empty refuses. */
  readonly allowedSigners: readonly string[];
  /** Override the markets API base (tests); defaults to the network's API. */
  readonly apiBase?: string;
  readonly signal?: AbortSignal;
  /** Called after every page with (verified entries, head sequence or null). */
  readonly onProgress?: (verified: number, headSequence: number | null) => void;
}

function fail(message: string): never {
  throw new Error(`Court audit chain: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafePositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isHex32(value: unknown): value is string {
  return typeof value === 'string' && HEX_32.test(value.toLowerCase());
}

function normalizeSigners(input: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const signer = raw.trim().toLowerCase();
    if (HEX_32.test(signer)) out.add(signer);
  }
  return out;
}

interface ParsedHead {
  readonly sequence: number;
  readonly eventId: string;
}

interface ParsedEntry {
  readonly sequence: number;
  readonly eventId: string;
  readonly previousHash: string;
  readonly signerPubkey: string;
  readonly action: string;
  readonly subject: string;
  readonly createdAtMs: number;
  readonly event: unknown;
}

function parseHead(raw: unknown): ParsedHead | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) fail('head is not an object');
  if (!isSafePositiveInt(raw.sequence)) fail('head sequence is invalid');
  if (!isHex32(raw.eventId)) fail('head eventId is invalid');
  if (!isHex32(raw.hash)) fail('head hash is invalid');
  const eventId = raw.eventId.toLowerCase();
  if ((raw.hash as string).toLowerCase() !== eventId) fail('head hash does not equal head eventId');
  return { sequence: raw.sequence, eventId };
}

function parseEntry(raw: unknown, index: number): ParsedEntry {
  const where = `entry ${index}`;
  if (!isRecord(raw)) fail(`${where} is not an object`);
  if (!isSafePositiveInt(raw.sequence)) fail(`${where} sequence is invalid`);
  if (!isHex32(raw.eventId)) fail(`${where} eventId is invalid`);
  if (!isHex32(raw.hash)) fail(`${where} hash is invalid`);
  if (!isHex32(raw.previousHash)) fail(`${where} previousHash is invalid`);
  if (!isHex32(raw.signerPubkey)) fail(`${where} signerPubkey is invalid`);
  if (typeof raw.action !== 'string' || raw.action.length === 0) fail(`${where} action is invalid`);
  if (typeof raw.subject !== 'string' || raw.subject.length === 0) fail(`${where} subject is invalid`);
  if (typeof raw.createdAt !== 'string') fail(`${where} createdAt is invalid`);
  const createdAtMs = Date.parse(raw.createdAt);
  if (!Number.isFinite(createdAtMs)) fail(`${where} createdAt is not a timestamp`);
  const eventId = raw.eventId.toLowerCase();
  if ((raw.hash as string).toLowerCase() !== eventId) fail(`${where} hash does not equal eventId`);
  return {
    sequence: raw.sequence,
    eventId,
    previousHash: (raw.previousHash as string).toLowerCase(),
    signerPubkey: (raw.signerPubkey as string).toLowerCase(),
    action: raw.action,
    subject: raw.subject,
    createdAtMs,
    event: raw.event,
  };
}

function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return `${(err as { code: CourtAuditErrorCode }).code}: ${err instanceof Error ? err.message : String(err)}`;
  }
  return err instanceof Error ? err.message : String(err);
}

function verifyEntryEvent(
  entry: ParsedEntry,
  chainId: string,
  signers: ReadonlySet<string>,
): CourtAuditRecord {
  if (!isRecord(entry.event)) fail(`entry ${entry.sequence} is missing its signed event body`);
  const event = entry.event as unknown as NostrEvent;
  if (event.kind !== 39009) fail(`entry ${entry.sequence} event has the wrong kind`);
  if (typeof event.id !== 'string' || event.id.toLowerCase() !== entry.eventId) {
    fail(`entry ${entry.sequence} event id does not match eventId`);
  }
  if (typeof event.pubkey !== 'string' || event.pubkey.toLowerCase() !== entry.signerPubkey) {
    fail(`entry ${entry.sequence} event signer does not match signerPubkey`);
  }
  let record: CourtAuditRecord;
  try {
    record = verifyCourtAuditEvent(event, {
      expectedChainId: chainId,
      allowedSigners: signers,
    });
  } catch (err) {
    fail(`entry ${entry.sequence} event rejected (${errorText(err)})`);
  }
  if (record.sequence !== entry.sequence) fail(`entry ${entry.sequence} event sequence does not match`);
  if (record.previousHash !== entry.previousHash) fail(`entry ${entry.sequence} event prev does not match`);
  if (record.action !== entry.action) fail(`entry ${entry.sequence} event action does not match`);
  if (record.subject !== entry.subject) fail(`entry ${entry.sequence} event subject does not match`);
  if (record.eventId !== entry.eventId) fail(`entry ${entry.sequence} event id does not match`);
  if (record.signerPubkey.toLowerCase() !== entry.signerPubkey) {
    fail(`entry ${entry.sequence} event signer does not match`);
  }
  return record;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchPageJson(
  url: string,
  signal: AbortSignal | undefined,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
    if (res.status === 429 && attempt < 2) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 65_000)
        : 60_000;
      await sleep(waitMs, signal);
      continue;
    }
    if (!res.ok) fail(`host API HTTP ${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      fail('host API returned invalid JSON');
    }
    if (!isRecord(body) || !isRecord(body.data)) fail('host API response is missing data');
    return body.data;
  }
  fail('host API kept rate limiting the chain request');
}

/**
 * Fetch and verify the host's complete kind-39009 audit chain.
 *
 * Always verifies hash linkage/link metadata and the pinned signer. When the
 * host includes event bodies (`eventsIncluded: true`) it ALSO verifies every
 * Nostr signature and binding; otherwise `signaturesVerified` is false and the
 * caller must not claim signatures were verified.
 */
export async function verifyCourtAuditChainFromHost(
  input: VerifyCourtAuditChainFromHostInput,
): Promise<CourtAuditHostVerification> {
  const signers = normalizeSigners(input.allowedSigners);
  if (signers.size === 0) fail('no pinned auditor key');
  const chainId = deriveCourtAuditChainId(input.network);
  const apiBase = (input.apiBase ?? baoNetworkEndpoints(input.network).api).replace(/\/+$/, '');
  let from = 1;
  let expectedSequence = 1;
  let previousHash = GENESIS_HASH;
  let previousEventTimestamp = -Infinity;
  let length = 0;
  let eventsIncluded: boolean | null = null;
  let apiHead: ParsedHead | null = null;
  let pages = 0;
  const latestActions: CourtAuditHostAction[] = [];

  for (;;) {
    if (pages >= COURT_AUDIT_API_MAX_PAGES) fail('host chain exceeds the page cap');
    const url = `${apiBase}/court/audit-chain?network=${encodeURIComponent(input.network)}`
      + `&from=${from}&limit=${COURT_AUDIT_API_PAGE_LIMIT}`;
    const data = await fetchPageJson(url, input.signal);
    pages += 1;

    if (data.network !== input.network) fail('host API returned a different network');
    if (typeof data.chainId !== 'string' || data.chainId.toLowerCase() !== chainId) {
      fail('host API chain id does not match the derived network chain id');
    }
    if (typeof data.eventsIncluded !== 'boolean') fail('host API eventsIncluded flag is missing');
    if (eventsIncluded === null) eventsIncluded = data.eventsIncluded;
    else if (eventsIncluded !== data.eventsIncluded) fail('host API eventsIncluded changed between pages');

    const head = parseHead(data.head);
    if (apiHead === null && head !== null) apiHead = head;
    else if (head !== null && (apiHead?.sequence !== head.sequence || apiHead?.eventId !== head.eventId)) {
      fail('host API head changed between pages');
    }

    if (!Array.isArray(data.entries)) fail('host API entries is not an array');
    for (const raw of data.entries) {
      const entry = parseEntry(raw, expectedSequence);
      if (entry.sequence !== expectedSequence) {
        fail(`expected sequence ${expectedSequence}, got ${entry.sequence}`);
      }
      if (entry.previousHash !== previousHash) {
        fail(`entry ${entry.sequence} previousHash does not match the prior entry`);
      }
      if (!signers.has(entry.signerPubkey)) {
        fail(`entry ${entry.sequence} signer is not pinned`);
      }
      if (eventsIncluded && entry.event !== undefined && entry.event !== null) {
        const record = verifyEntryEvent(entry, chainId, signers);
        if (record.timestamp < previousEventTimestamp) {
          fail(`entry ${entry.sequence} event timestamp regresses`);
        }
        previousEventTimestamp = record.timestamp;
      } else if (eventsIncluded) {
        fail(`entry ${entry.sequence} is missing its signed event body`);
      }
      previousHash = entry.eventId;
      expectedSequence += 1;
      length += 1;
      latestActions.push({
        sequence: entry.sequence,
        action: entry.action,
        subject: entry.subject,
        eventId: entry.eventId,
        timestamp: Math.floor(entry.createdAtMs / 1000),
        chainId,
      });
      if (latestActions.length > HOST_AUDIT_ACTION_CAP) latestActions.shift();
    }

    const pagination = data.pagination;
    if (!isRecord(pagination)) fail('host API pagination is missing');
    const nextFrom = pagination.nextFrom;
    input.onProgress?.(length, apiHead?.sequence ?? null);

    if (length === 0) {
      if (apiHead !== null) fail('host API reported a head on an empty chain');
      if (nextFrom !== null && nextFrom !== undefined) fail('host API paginated an empty chain');
      break;
    }
    if (nextFrom === null || nextFrom === undefined) break;
    if (nextFrom !== expectedSequence) {
      fail(`host API nextFrom ${String(nextFrom)} does not follow entry ${expectedSequence - 1}`);
    }
    from = nextFrom;
  }

  if (length === 0) {
    if (apiHead !== null) fail('host API reported a head on an empty chain');
    return {
      chainId,
      network: input.network,
      length: 0,
      head: null,
      eventsIncluded: eventsIncluded === true,
      signaturesVerified: false,
      latestActions: [],
      pages,
    };
  }
  if (apiHead === null) fail('host API returned entries without a head');
  if (apiHead.sequence !== expectedSequence - 1) {
    fail(`head sequence ${apiHead.sequence} does not match verified length ${length}`);
  }
  if (apiHead.eventId !== previousHash) fail('head eventId does not match the last verified entry');

  return {
    chainId,
    network: input.network,
    length,
    head: apiHead,
    eventsIncluded: eventsIncluded === true,
    signaturesVerified: eventsIncluded === true,
    latestActions,
    pages,
  };
}
