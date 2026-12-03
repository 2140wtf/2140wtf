/**
 * caseLane - the PURE fold behind the v0.18.1 escalation lane and the signed
 * court audit chain on the 2140 court surface.
 *
 * PURE: every input is injected - observed events, the case policy and (where
 * known) the case bond. Nothing here publishes, signs, or runs a reducer. That
 * last rule is deliberate and recorded in the vendored sync notes: this client
 * READS court state, it does not replay `CourtConfirmationMachineState`. The
 * engine's pure codecs are used as VALIDATORS of observed data, so an event that
 * the reducer would refuse can never be rendered as authority.
 *
 * Wire contract: the escalation-request event kind is a HOST choice (the engine
 * takes it as `expectedKind`; see `courtEscalationRequest.ts`). It therefore
 * arrives as an argument, never as a guess - when the caller has no contract,
 * `foldCaseLane` is not called and the UI says "not configured". The env-var
 * path in `courtLaneConfig.ts` is a documented STOPGAP; the real kind, policy
 * declaration and chain id must come from the BAO Court host/ADR.
 *
 * No formula is re-derived here. Bond multiples come from
 * `escalationBondMultiple` / `cumulativeLadderBondMultiple`; parsing and the
 * signature/author/time/content bind come from `parseCourtEscalationRequest` /
 * `escalationRequestBindingFromSignedEvent`; audit verification comes from
 * `verifyCourtAuditChain`. This module only decides WHICH observed events may be
 * displayed, mirroring the reducer's refusals (`confirmationMachineHandlers.ts`)
 * so an event the machine would reject is never rendered as authority. The
 * reducer remains the authority; this fold never mints state and never signs.
 *
 * Mirrored engine rules (each one is pinned by a test):
 *   - signature + author + `created_at` + canonical content bind, via
 *     `escalationRequestBindingFromSignedEvent` (r10-3);
 *   - a request must not cross cases (r8-2);
 *   - a CONCESSION is not an escalation (r9-3);
 *   - a per-round witness must be distinct from the membership bond and must
 *     never repeat (R31/R33, `confirmationMachineHandlers.ts`);
 *   - a strict case (`requireRoundBond`) refuses a missing witness unless the
 *     break-glass host policy is frozen on (`confirmationMachineHandlers.ts`).
 *
 * Audit: kind 39009 events are grouped by their `chain` tag, sorted by `seq`, and
 * verified with `verifyCourtAuditChain` against the PINNED signer set. An
 * unpinned signer set is not a weaker check - it is no check, so it reports
 * "not configured" and verifies nothing.
 */
import {
  COURT_AUDIT_KIND,
  CourtAuditError,
  verifyCourtAuditChain,
  type CourtAuditErrorCode,
  type CourtAuditHead,
} from '@/baofund/court-core/courtAudit';
import {
  escalationRequestBindingFromSignedEvent,
  hashCourtEscalationRequest,
  parseCourtEscalationRequest,
  type CourtEscalationRequest,
} from '@/baofund/court-core/courtEscalationRequest';
import {
  cumulativeLadderBondMultiple,
  escalationBondMultiple,
} from '@/baofund/court-core/ladderEconomics';
import { MAX_LADDER_ROUNDS } from '@/baofund/court-core/confirmationMachineCore';
import { verifyCourtEvent, type CourtEvent } from './jurorCandidacy';

/** Structural event type, shared with the existing court folds. */
export type LaneEvent = CourtEvent;

/** Cap on escalation events folded per case (a relay cannot grow state forever). */
export const MAX_LANE_EVENTS = 200;
/** Cap on audit events folded per panel flush. */
export const MAX_AUDIT_ENTRIES = 500;
/** Cap on distinct audit chains considered (one host chain is the real case). */
export const MAX_AUDIT_CHAINS = 8;
/** Cap on audit actions surfaced for display. */
export const MAX_AUDIT_ACTIONS = 5;
/** Cap on retained refusal records (the COUNT is never capped). */
export const MAX_LANE_REFUSALS = 50;
/** Legitimate court events are small; anything larger is not one. */
const MAX_EVENT_CONTENT_CHARS = 65_536;
const MAX_EVENT_TAGS = 256;
const MAX_EVENT_TAG_VALUE_CHARS = 8_192;

const HEX_32 = /^[0-9a-f]{64}$/;

/**
 * The case policy as OBSERVED. `null` means "not declared by anything this
 * client can verify" - it is never coerced to `false`, because "this case is
 * legacy" is a claim and an undeclared case has not made it.
 */
export interface CasePolicy {
  /** Declared ladder cap (1..5), or null when the case does not declare one. */
  readonly maxLadderRounds: number | null;
  /** Declared strict ladder policy (`requireRoundBond`), or null. */
  readonly requireRoundBond: boolean | null;
  /** Declared break-glass policy (`hostEscalation`), or null. */
  readonly hostEscalation: boolean | null;
  /** Declared confirmation quorum, or null. */
  readonly confirmQuorum: number | null;
  /** Observed juror roster size (from the signed selection), or null. */
  readonly rosterSize: number | null;
}

/** A policy nothing has declared yet. */
export const UNKNOWN_CASE_POLICY: CasePolicy = {
  maxLadderRounds: null,
  requireRoundBond: null,
  hostEscalation: null,
  confirmQuorum: null,
  rosterSize: null,
};

export type LaneRefusalReason =
  | 'wrong-kind'
  | 'oversized'
  | 'unverified'
  | 'malformed'
  | 'unbound'
  | 'wrong-case'
  | 'missing-round-bond'
  | 'membership-bond-relabelled'
  | 'reused-round-bond';

export interface LaneRefusal {
  readonly eventId: string;
  readonly reason: LaneRefusalReason;
}

/** One verified escalation request, folded to display shape. */
export interface EscalationRow {
  /**
   * The ladder round this escalation OPENS (`request.round + 1`), matching
   * `CourtEscalationRecord.round` in the machine.
   */
  readonly openedRound: number;
  /** The RESOLVED round the challenger escalated past (`request.round`). */
  readonly resolvedRound: number;
  readonly authority: 'challenger';
  readonly challengerPubkey: string;
  /** Recomputed canonical v2 hash of the request (not the host's claim). */
  readonly requestHash: string;
  readonly bondTxid: string;
  /** Membership (challenge) bond witness. */
  readonly bondProofHash: string;
  /** Per-round witness; null on a legacy (v0.12) case. */
  readonly roundBondProofHash: string | null;
  /**
   * `fresh` - a distinct per-round witness was paid for this rung;
   * `legacy` - no per-round witness (one bond funds the ladder).
   */
  readonly perRoundWitness: 'fresh' | 'legacy';
  readonly eventId: string;
  readonly signedAtSec: number;
}

/** One verified concession (the challenger drops the appeal). */
export interface ConcessionRow {
  readonly resolvedRound: number;
  readonly challengerPubkey: string;
  readonly requestHash: string;
  readonly eventId: string;
  readonly signedAtSec: number;
}

export interface LadderRoundBond {
  /** Ladder round R (1-based). */
  readonly round: number;
  /** ΔC_R / b0 = 3^R - the bond paid to open this rung. */
  readonly roundMultiple: number;
  /** C_R / b0 = (3^(R+1)-1)/2 - cumulative, including the case challenge bond. */
  readonly cumulativeMultiple: number;
}

export interface LadderBondView {
  /**
   * The case challenge bond b0 in sats, when the caller can supply it. The
   * escalation request carries a txid and witness hashes, never an amount, so
   * the honest default is null and the UI shows multiples only.
   */
  readonly baseSats: number | null;
  readonly rounds: readonly LadderRoundBond[];
  /** `case` when the table stops at a declared cap, `protocol` at the ceiling. */
  readonly cappedBy: 'case' | 'protocol';
}

export interface CaseLaneView {
  readonly caseId: string;
  readonly policy: CasePolicy;
  /** true = strict ladder, false = legacy, null = not declared. */
  readonly strict: boolean | null;
  /** Highest round OPENED by a verified escalation (0 = none). */
  readonly latestRound: number;
  readonly escalations: readonly EscalationRow[];
  readonly concessions: readonly ConcessionRow[];
  /** Refusals retained for display (capped; `refusedCount` is the real count). */
  readonly refusals: readonly LaneRefusal[];
  readonly refusedCount: number;
  readonly bond: LadderBondView;
}

export interface FoldCaseLaneInput {
  readonly caseId: string;
  /**
   * The host's escalation-request event kind. There is no engine default: the
   * route chooses it and the binding checks it (r10-3).
   */
  readonly expectedKind: number;
  readonly events: readonly LaneEvent[];
  readonly policy?: Partial<CasePolicy>;
  readonly baseBondSats?: number | null;
  readonly maxEvents?: number;
}

/** Coerce a caller-supplied policy into the fail-closed observed shape. */
export function normaliseCasePolicy(input?: Partial<CasePolicy>): CasePolicy {
  const raw = input ?? {};
  const rounds = raw.maxLadderRounds;
  const quorum = raw.confirmQuorum;
  const roster = raw.rosterSize;
  return {
    maxLadderRounds:
      Number.isSafeInteger(rounds) && (rounds as number) >= 1 && (rounds as number) <= MAX_LADDER_ROUNDS
        ? (rounds as number)
        : null,
    requireRoundBond: typeof raw.requireRoundBond === 'boolean' ? raw.requireRoundBond : null,
    hostEscalation: typeof raw.hostEscalation === 'boolean' ? raw.hostEscalation : null,
    confirmQuorum:
      Number.isSafeInteger(quorum) && (quorum as number) >= 1 ? (quorum as number) : null,
    rosterSize:
      Number.isSafeInteger(roster) && (roster as number) >= 1 ? (roster as number) : null,
  };
}

/**
 * The per-round / cumulative ladder bond table, multiples of b0.
 *
 * Exported so the panel can render the reference schedule without inventing a
 * case: the escalation request carries a txid and witness hashes, never an
 * amount, so multiples are the honest unit.
 */
export function ladderBondTable(
  policy?: Partial<CasePolicy>,
  baseBondSats?: number | null,
): LadderBondView {
  const normalised = normaliseCasePolicy(policy);
  const cappedBy: LadderBondView['cappedBy'] =
    normalised.maxLadderRounds === null ? 'protocol' : 'case';
  const cap = normalised.maxLadderRounds ?? MAX_LADDER_ROUNDS;
  const rounds: LadderRoundBond[] = [];
  for (let round = 1; round <= cap; round += 1) {
    try {
      rounds.push({
        round,
        roundMultiple: escalationBondMultiple(round),
        cumulativeMultiple: cumulativeLadderBondMultiple(round),
      });
    } catch {
      // A round outside the engine's ladder is not renderable; the loop is
      // already clamped, so this only guards a future ceiling change.
      break;
    }
  }
  return {
    baseSats:
      typeof baseBondSats === 'number' && Number.isSafeInteger(baseBondSats) && baseBondSats > 0
        ? baseBondSats
        : null,
    rounds,
    cappedBy,
  };
}

/**
 * Best-effort routing key for an escalation event, used ONLY to group events
 * per case before folding. Grouping is untrusted bookkeeping: every event is
 * re-verified and re-bound inside `foldCaseLane`, so a hostile `caseId` in a
 * content body can at most file the event under a case whose fold then refuses
 * it (`wrong-case`).
 */
export function escalationCaseId(event: LaneEvent): string | null {
  if (!event || typeof event.content !== 'string') return null;
  if (event.content.length > MAX_EVENT_CONTENT_CHARS) return null;
  try {
    const value: unknown = JSON.parse(event.content);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const caseId = (value as Record<string, unknown>).caseId;
    if (typeof caseId !== 'string') return null;
    if (caseId.length === 0 || caseId.length > 256) return null;
    return caseId;
  } catch {
    return null;
  }
}

/** Drop an oversized event before any parser sees it (relay is untrusted). */function sizeCapped(event: LaneEvent): boolean {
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

function byCreatedAtThenId(a: LaneEvent, b: LaneEvent): number {
  if (a.created_at !== b.created_at) return a.created_at - b.created_at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Rebuild the request a signed event carries.
 *
 * The host publishes `courtEscalationRequestSignedContent(request)` as
 * `content` and then sets `eventId` to the resulting event id (the id cannot be
 * inside its own digest), so a READER does the inverse: parse the content and
 * bind `eventId` to the event it arrived on. Duplicate JSON keys are not
 * re-scanned here - `escalationRequestBindingFromSignedEvent` compares the
 * content bytes with the canonical serialization, so any extra or duplicated
 * field makes the binding refuse the request.
 */
function requestFromEvent(event: LaneEvent): CourtEscalationRequest {
  let value: unknown;
  try {
    value = JSON.parse(event.content);
  } catch {
    throw new Error('escalation request content is not JSON');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('escalation request content is not an object');
  }
  return parseCourtEscalationRequest({
    ...(value as Record<string, unknown>),
    eventId: event.id,
  });
}

/**
 * Fold observed escalation-request events into the case's ladder lane.
 *
 * Deterministic and order-independent: events are sorted before folding, so the
 * "first claimant of a witness" verdict does not depend on relay delivery order.
 * Never throws: every refusal becomes a typed row/reason.
 */
export function foldCaseLane(input: FoldCaseLaneInput): CaseLaneView {
  const policy = normaliseCasePolicy(input.policy);
  const strict = policy.requireRoundBond;
  const cap = Math.min(
    Math.max(1, input.maxEvents ?? MAX_LANE_EVENTS),
    MAX_LANE_EVENTS,
  );
  const events = [...input.events].sort(byCreatedAtThenId).slice(0, cap);

  const escalations: EscalationRow[] = [];
  const concessions: ConcessionRow[] = [];
  const refusals: LaneRefusal[] = [];
  let refusedCount = 0;
  const refuse = (eventId: string, reason: LaneRefusalReason) => {
    refusedCount += 1;
    if (refusals.length < MAX_LANE_REFUSALS) refusals.push({ eventId, reason });
  };

  // Witnesses consumed by ACCEPTED escalations, and every accepted membership
  // bond of this case (the engine refuses a round bond that relabels any of
  // them). A refused row never reserves a witness.
  const consumedRoundBonds = new Set<string>();
  const membershipBonds = new Set<string>();

  for (const event of events) {
    if (!event || typeof event !== 'object' || event.kind !== input.expectedKind) {
      refuse(event?.id ?? '', 'wrong-kind');
      continue;
    }
    if (sizeCapped(event)) {
      refuse(event.id, 'oversized');
      continue;
    }
    if (!verifyCourtEvent(event)) {
      refuse(event.id, 'unverified');
      continue;
    }
    let request: CourtEscalationRequest;
    try {
      request = requestFromEvent(event);
    } catch {
      refuse(event.id, 'malformed');
      continue;
    }
    try {
      escalationRequestBindingFromSignedEvent(request, event, input.expectedKind);
    } catch {
      // Signature, author, created_at or canonical-content mismatch. The body is
      // a set of retypeable fields; only the signed bytes are authority (r10-3).
      refuse(event.id, 'unbound');
      continue;
    }
    if (request.caseId !== input.caseId) {
      refuse(event.id, 'wrong-case');
      continue;
    }

    const requestHash = safeRequestHash(request);
    if (request.concession) {
      concessions.push({
        resolvedRound: request.round,
        challengerPubkey: request.challengerPubkey,
        requestHash,
        eventId: event.id,
        signedAtSec: request.signedAtSec,
      });
      continue;
    }

    const roundBond = request.roundBondProofHash;
    if (roundBond === null) {
      // A strict case refuses a missing per-round witness - except under the
      // frozen break-glass host policy, where the host may open rounds itself.
      if (strict === true && policy.hostEscalation !== true) {
        refuse(event.id, 'missing-round-bond');
        continue;
      }
    } else {
      if (roundBond === request.bondProofHash || membershipBonds.has(roundBond)) {
        // Relabelling a membership bond is not a payment (R31/R33).
        refuse(event.id, 'membership-bond-relabelled');
        continue;
      }
      if (consumedRoundBonds.has(roundBond)) {
        refuse(event.id, 'reused-round-bond');
        continue;
      }
    }

    if (roundBond !== null) consumedRoundBonds.add(roundBond);
    membershipBonds.add(request.bondProofHash);
    escalations.push({
      openedRound: request.round + 1,
      resolvedRound: request.round,
      authority: 'challenger',
      challengerPubkey: request.challengerPubkey,
      requestHash,
      bondTxid: request.bondTxid,
      bondProofHash: request.bondProofHash,
      roundBondProofHash: roundBond,
      perRoundWitness: roundBond === null ? 'legacy' : 'fresh',
      eventId: event.id,
      signedAtSec: request.signedAtSec,
    });
  }

  const latestRound = escalations.reduce((max, row) => Math.max(max, row.openedRound), 0);

  return {
    caseId: input.caseId,
    policy,
    strict,
    latestRound,
    escalations,
    concessions,
    refusals,
    refusedCount,
    bond: ladderBondTable(policy, input.baseBondSats),
  };
}

/** The canonical request hash, or the all-zero sentinel when the codec refuses. */
function safeRequestHash(request: CourtEscalationRequest): string {
  try {
    return hashCourtEscalationRequest(request);
  } catch {
    // Unreachable after a successful binding (the request was just validated);
    // the sentinel keeps the row renderable without claiming a digest.
    return '0'.repeat(64);
  }
}

export interface AuditAction {
  readonly sequence: number;
  readonly action: string;
  readonly subject: string;
  readonly eventId: string;
  readonly timestamp: number;
  readonly chainId: string;
}

export interface AuditChainView {
  /** False when this build has no pinned signer set: nothing is verified. */
  readonly configured: boolean;
  readonly verified: boolean;
  /** The pinned chain id, or the single observed one; null when none/ambiguous. */
  readonly chainId: string | null;
  readonly chainCount: number;
  /** Entries in the verified head chain (0 when none observed). */
  readonly length: number;
  readonly head: CourtAuditHead | null;
  /** Last actions of the head chain, oldest first, bounded. */
  readonly actions: readonly AuditAction[];
  /** First verification failure; null when verified or nothing to verify. */
  readonly error: CourtAuditErrorCode | null;
  /** Entries the relay served that this fold refused before verification. */
  readonly rejected: number;
}

export interface FoldAuditChainInput {
  readonly events: readonly LaneEvent[];
  /** Pinned signer set. Empty = not configured (verify nothing). */
  readonly allowedSigners: readonly string[];
  readonly expectedChainId?: string | null;
  readonly maxEntries?: number;
  readonly maxActions?: number;
}

const EMPTY_AUDIT: AuditChainView = {
  configured: false,
  verified: false,
  chainId: null,
  chainCount: 0,
  length: 0,
  head: null,
  actions: [],
  error: null,
  rejected: 0,
};

function auditErrorCode(error: unknown): CourtAuditErrorCode {
  return error instanceof CourtAuditError ? error.code : 'malformed';
}

/**
 * Fold observed kind-39009 events into a chain status.
 *
 * `chain` is a 5-character tag and strfry indexes single-character tags only
 * (the same lesson as `#market` in `disputeStatus.ts`), so the caller queries by
 * `authors` + `kinds` and this fold groups client-side. Grouping is untrusted
 * bookkeeping; every group is then fully verified (signature, version, links,
 * sequence, timestamps, signer pin) by the engine.
 *
 * Fail-closed: with no pinned signer the result is `configured: false` and
 * `verified: false`, never a green state, because a chain signed by anyone is a
 * chain anyone can mint.
 */
export function foldAuditChain(input: FoldAuditChainInput): AuditChainView {
  const signers = [...new Set(
    (input.allowedSigners ?? [])
      .map((s) => (typeof s === 'string' ? s.trim().toLowerCase() : ''))
      .filter((s) => HEX_32.test(s)),
  )];
  if (signers.length === 0) return EMPTY_AUDIT;

  const limit = Math.min(Math.max(1, input.maxEntries ?? MAX_AUDIT_ENTRIES), MAX_AUDIT_ENTRIES);
  const expected = typeof input.expectedChainId === 'string' && HEX_32.test(input.expectedChainId.toLowerCase())
    ? input.expectedChainId.toLowerCase()
    : null;
  const actionsCap = Math.min(Math.max(1, input.maxActions ?? MAX_AUDIT_ACTIONS), MAX_AUDIT_ACTIONS);
  const allowedSigners = new Set(signers);

  const groups = new Map<string, LaneEvent[]>();
  let rejected = 0;
  let served = 0;

  for (const event of input.events) {
    if (served >= limit) break;
    if (!event || typeof event !== 'object' || event.kind !== COURT_AUDIT_KIND) continue;
    served += 1;
    if (sizeCapped(event)) {
      // An oversized event cannot be verified, so the chain it claims to belong
      // to cannot be shown as complete. Count it and let the verdict go red
      // (dropping can only remove confidence, never create it).
      rejected += 1;
      continue;
    }
    const chainTag = event.tags.find((tag) => tag[0] === 'chain')?.[1];
    if (typeof chainTag !== 'string') continue;
    const chainId = chainTag.toLowerCase();
    if (!HEX_32.test(chainId)) continue;
    if (expected !== null && chainId !== expected) continue;
    const bucket = groups.get(chainId);
    if (bucket) bucket.push(event);
    else groups.set(chainId, [event]);
  }

  const chains = [...groups.entries()].slice(0, MAX_AUDIT_CHAINS);
  if (chains.length === 0) {
    return {
      ...EMPTY_AUDIT,
      configured: true,
      verified: rejected === 0,
      rejected,
      error: rejected === 0 ? null : 'malformed',
    };
  }

  let firstError: CourtAuditErrorCode | null = rejected === 0 ? null : 'malformed';
  let headChain: { chainId: string; events: LaneEvent[]; head: CourtAuditHead } | null = null;
  let chainCount = 0;

  for (const [chainId, bucket] of chains) {
    const ordered = [...bucket].sort((a, b) => {
      const seqA = Number(a.tags.find((t) => t[0] === 'seq')?.[1] ?? 0);
      const seqB = Number(b.tags.find((t) => t[0] === 'seq')?.[1] ?? 0);
      if (seqA !== seqB) return seqA - seqB;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    try {
      const result = verifyCourtAuditChain(ordered, {
        expectedChainId: chainId,
        allowedSigners,
      });
      if (result.head === null) continue;
      chainCount += 1;
      if (
        headChain === null
        || result.head.sequence > headChain.head.sequence
        || (result.head.sequence === headChain.head.sequence && chainId < headChain.chainId)
      ) {
        headChain = { chainId, events: ordered, head: result.head };
      }
    } catch (error) {
      chainCount += 1;
      if (firstError === null) firstError = auditErrorCode(error);
    }
  }

  const verified = firstError === null;
  const actions: AuditAction[] = headChain === null
    ? []
    : headChain.events
      .slice(-actionsCap)
      .map((event) => ({
        sequence: Number(event.tags.find((t) => t[0] === 'seq')?.[1] ?? 0),
        action: event.tags.find((t) => t[0] === 'action')?.[1] ?? '',
        subject: event.tags.find((t) => t[0] === 'subject')?.[1] ?? '',
        eventId: event.id,
        timestamp: event.created_at,
        chainId: headChain!.chainId,
      }))
      .filter((row) => Number.isSafeInteger(row.sequence) && row.sequence > 0);

  return {
    configured: true,
    verified,
    chainId: headChain?.chainId ?? expected,
    chainCount,
    length: headChain?.events.length ?? 0,
    head: headChain?.head ?? null,
    actions,
    error: firstError,
    rejected,
  };
}
