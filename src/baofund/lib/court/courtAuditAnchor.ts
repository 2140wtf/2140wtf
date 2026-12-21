/**
 * courtAuditAnchor - the HONEST head-anchor receipt for the BAO Court audit
 * chain.
 *
 * The host keeps the authoritative kind-39009 audit chain in Postgres and
 * publishes the chain through the read-only audit-chain API
 * (`GET /v1/court/audit-chain`). On the relay it publishes a kind-31337 head
 * ANCHOR: a signed statement of the form "chain <id> is at sequence N with
 * head hash H as of T". This module verifies that statement and nothing more.
 *
 * ## What a verified anchor proves, and what it does not
 *
 * It proves: a pinned auditor key signed, for this network, "the chain was at
 * (N, H) at time T". It does NOT prove the chain itself, its history, or any
 * individual entry: those bytes are not on the relay; the full chain is
 * verified separately through the host audit-chain API. The UI therefore says
 * "head anchored · seq N" and "receipt only" - never "chain verified" from the
 * anchor alone.
 *
 * The anchor's kinds and tags are the host's wire contract (verified live for
 * testnet on 2026-12-04): kind 31337, `l=bao-court-audit-head`, `n=<network>`,
 * `chain=<chainId>` where the chain id is sha256("BAO-Court/AuditChain/v1\0" +
 * network). Nothing here accepts an anchor whose tags and content disagree.
 *
 * Pure: no I/O, no clock, no network. Every gate fails closed.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { BaoNetworkId } from '@/lib/baoNetwork';
import { verifyCourtEvent, type CourtEvent } from './jurorCandidacy';

/** Head-anchor event kind (BAO Court host wire contract). */
export const COURT_AUDIT_ANCHOR_KIND = 31_337;
/** `l` tag value that marks a Court head anchor (vs the market audit stream). */
export const COURT_AUDIT_ANCHOR_LABEL = 'bao-court-audit-head';
/** Domain string hashed with the network to derive the chain id. */
export const COURT_AUDIT_CHAIN_DOMAIN = 'BAO-Court/AuditChain/v1';
/** Content schema version the host publishes. */
export const COURT_AUDIT_ANCHOR_VERSION = 1;
/** Cap on anchors folded per query (the relay returns a handful). */
export const MAX_AUDIT_ANCHORS = 10;

const HEX_32 = /^[0-9a-f]{64}$/;
const MAX_EVENT_CONTENT_CHARS = 4_096;
const MAX_EVENT_TAGS = 64;
const MAX_EVENT_TAG_VALUE_CHARS = 512;

const encoder = new TextEncoder();

export type CourtAuditNetwork = BaoNetworkId;

/**
 * The chain id for a network: `sha256("BAO-Court/AuditChain/v1\0" + network)`.
 *
 * Derived, never configured - a client that took the id from env could be
 * pointed at another deployment's chain by a build mistake. The host derives it
 * the same way, which is why the testnet anchor's `chain` tag equals this
 * value.
 */
export function deriveCourtAuditChainId(network: CourtAuditNetwork): string {
  return bytesToHex(sha256(encoder.encode(`${COURT_AUDIT_CHAIN_DOMAIN}\u0000${network}`)));
}

/** One verified head anchor, folded to display shape. */
export interface CourtAuditAnchor {
  readonly eventId: string;
  readonly signer: string;
  readonly chainId: string;
  readonly network: CourtAuditNetwork;
  /** Chain sequence the head was at when anchored. */
  readonly sequence: number;
  /** The chain head's event id at that sequence. */
  readonly headHash: string;
  /** The head entry's own timestamp (unix seconds). */
  readonly headTimestamp: number;
  /** When the host published the anchor (unix seconds). */
  readonly anchoredAt: number;
}

export type CourtAuditAnchorRejection =
  | 'kind'
  | 'oversized'
  | 'label'
  | 'network'
  | 'chain'
  | 'content'
  | 'signature'
  | 'signer';

export interface CourtAuditAnchorRejectionCount {
  readonly reason: CourtAuditAnchorRejection;
  readonly count: number;
}

export interface CourtAuditAnchorView {
  /** False when this build pins no auditor key for the network. */
  readonly configured: boolean;
  /** True only when a pinned signer's anchor passed every gate. */
  readonly verified: boolean;
  readonly latest: CourtAuditAnchor | null;
  /** Events that claimed to be Court anchors (kind + label), verified or not. */
  readonly observedCount: number;
  /** Claimed anchors this fold refused. */
  readonly rejected: number;
  readonly rejections: readonly CourtAuditAnchorRejectionCount[];
}

/** The honest empty state. `configured` is false until a key is pinned. */
export function emptyAuditAnchorView(configured = false): CourtAuditAnchorView {
  return {
    configured,
    verified: false,
    latest: null,
    observedCount: 0,
    rejected: 0,
    rejections: [],
  };
}

export interface FoldAuditAnchorsInput {
  readonly network: CourtAuditNetwork;
  /** Pinned auditor pubkeys (lowercase 64-hex). Empty = not configured. */
  readonly allowedSigners: readonly string[];
}

interface ParsedAnchor {
  readonly anchor: CourtAuditAnchor;
}

function exactlyOneTag(tags: readonly string[][], name: string): string | null {
  const matches = tags.filter((tag) => tag[0] === name);
  if (matches.length !== 1 || matches[0].length !== 2) return null;
  return matches[0][1] ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafePositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function hasCappedSize(event: CourtEvent): boolean {
  if (typeof event.content === 'string' && event.content.length > MAX_EVENT_CONTENT_CHARS) return true;
  if (!Array.isArray(event.tags) || event.tags.length > MAX_EVENT_TAGS) return true;
  for (const tag of event.tags) {
    if (!Array.isArray(tag)) return true;
    for (const value of tag) {
      if (typeof value === 'string' && value.length > MAX_EVENT_TAG_VALUE_CHARS) return true;
    }
  }
  return false;
}

/**
 * Parse one claimed Court anchor into a candidate, or return the first refusal.
 *
 * Order is cheapest-first and fail-closed: kind, size, label, network, chain,
 * content, signature, signer. The two tag gates come BEFORE the signature check
 * so an unrelated 31337 event never costs a Schnorr verification.
 */
function parseAnchor(
  event: CourtEvent,
  network: CourtAuditNetwork,
  chainId: string,
  signers: ReadonlySet<string>,
): ParsedAnchor | CourtAuditAnchorRejection {
  if (!event || typeof event !== 'object' || event.kind !== COURT_AUDIT_ANCHOR_KIND) return 'kind';
  if (hasCappedSize(event)) return 'oversized';
  if (exactlyOneTag(event.tags, 'l') !== COURT_AUDIT_ANCHOR_LABEL) return 'label';
  if (exactlyOneTag(event.tags, 'n') !== network) return 'network';
  if (exactlyOneTag(event.tags, 'chain') !== chainId) return 'chain';

  let content: unknown;
  try {
    content = JSON.parse(event.content);
  } catch {
    return 'content';
  }
  if (!isRecord(content)) return 'content';
  // The host ADR fixes the schema; `v` is compared by value so a JSON string
  // "1" and a JSON number 1 (the same claim) are not a spoofing boundary.
  if (content.v !== COURT_AUDIT_ANCHOR_VERSION && content.v !== String(COURT_AUDIT_ANCHOR_VERSION)) {
    return 'content';
  }
  if (content.chainId !== chainId) return 'content';
  if (content.network !== network) return 'content';
  if (!isSafePositiveInt(content.sequence)) return 'content';
  if (typeof content.headHash !== 'string' || !HEX_32.test(content.headHash)) return 'content';
  if (!isSafeNonNegativeInt(content.headTimestamp)) return 'content';
  if (!isSafeNonNegativeInt(content.anchoredAt)) return 'content';
  // An anchor cannot predate the head it anchors. Tolerating that would let a
  // replayed older head claim a newer position by rewriting only `anchoredAt`.
  if (content.anchoredAt < content.headTimestamp) return 'content';

  // The host publishes `seq` / `head` / `head_ts` tags that repeat the content.
  // They are not needed to verify (the content is signed), but a disagreement is
  // a malformed anchor, not a fact - refuse it. Absent tags are tolerated: an
  // older host schema must not be silently reinterpreted, but it also must not
  // be invented.
  const mirrored: ReadonlyArray<readonly [string, string]> = [
    ['seq', String(content.sequence)],
    ['head', content.headHash],
    ['head_ts', String(content.headTimestamp)],
  ];
  for (const [name, expected] of mirrored) {
    const matches = event.tags.filter((tag) => tag[0] === name);
    if (matches.length > 1) return 'content';
    if (matches.length === 1 && (matches[0].length !== 2 || matches[0][1] !== expected)) {
      return 'content';
    }
  }

  if (!verifyCourtEvent(event)) return 'signature';
  const signer = typeof event.pubkey === 'string' ? event.pubkey.toLowerCase() : '';
  if (!signers.has(signer)) return 'signer';

  return {
    anchor: {
      eventId: event.id,
      signer,
      chainId,
      network,
      sequence: content.sequence,
      headHash: content.headHash,
      headTimestamp: content.headTimestamp,
      anchoredAt: content.anchoredAt,
    },
  };
}

/**
 * Fold observed kind-31337 events into "the latest verified head anchor, or an
 * honest refusal".
 *
 * Selection is deterministic and independent of relay order: highest
 * `sequence` wins, then highest `anchoredAt`, then lowest event id. A tie in
 * sequence with different head hashes is possible (an equivocating host); this
 * function does not hide it - the winner is deterministic and the caller can
 * compare `observedCount` with the number of distinct heads if it needs to.
 */
export function foldAuditAnchors(
  events: readonly CourtEvent[],
  input: FoldAuditAnchorsInput,
): CourtAuditAnchorView {
  const network = input.network;
  const signers = new Set(
    (input.allowedSigners ?? [])
      .map((signer) => (typeof signer === 'string' ? signer.trim().toLowerCase() : ''))
      .filter((signer) => HEX_32.test(signer)),
  );
  const configured = signers.size > 0;
  const chainId = deriveCourtAuditChainId(network);

  const candidates: CourtAuditAnchor[] = [];
  const reasons = new Map<CourtAuditAnchorRejection, number>();
  let observedCount = 0;
  let rejected = 0;

  const list = [...events]
    // Keep the NEWEST anchors when a relay over-delivers: `created_at` is the
    // only ordering a relay promises, and a stale slice must not hide the
    // current head.
    .sort((a, b) => (b?.created_at ?? 0) - (a?.created_at ?? 0))
    .slice(0, MAX_AUDIT_ANCHORS);
  for (const event of list) {
    if (!event || typeof event !== 'object' || event.kind !== COURT_AUDIT_ANCHOR_KIND) {
      rejected += 1;
      reasons.set('kind', (reasons.get('kind') ?? 0) + 1);
      continue;
    }
    // "Observed" means it CLAIMS to be a Court anchor. A 31337 event without
    // the label (the market audit stream) is not a Court anchor at all.
    const claimsCourt = Array.isArray(event.tags)
      && event.tags.some((tag) => (
        Array.isArray(tag) && tag[0] === 'l' && tag[1] === COURT_AUDIT_ANCHOR_LABEL
      ));
    if (claimsCourt) observedCount += 1;

    const parsed = parseAnchor(event, network, chainId, signers);
    if (typeof parsed !== 'string') {
      candidates.push(parsed.anchor);
      continue;
    }
    rejected += 1;
    reasons.set(parsed, (reasons.get(parsed) ?? 0) + 1);
  }

  candidates.sort((a, b) => {
    if (a.sequence !== b.sequence) return b.sequence - a.sequence;
    if (a.anchoredAt !== b.anchoredAt) return b.anchoredAt - a.anchoredAt;
    return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
  });

  const latest = candidates[0] ?? null;
  return {
    configured,
    verified: latest !== null,
    latest,
    observedCount,
    rejected,
    rejections: [...reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => (a.count !== b.count ? b.count - a.count : a.reason < b.reason ? -1 : 1)),
  };
}
