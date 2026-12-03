/**
 * caseLane fold tests.
 *
 * Fixtures are REAL signed events: the vendored codecs build the templates and
 * `finalizeEvent` signs them, so the verify-before-parse gate, the escalation
 * request binding (author/created_at/canonical content) and the audit chain
 * verifier are exercised end-to-end, never mocked.
 *
 * The escalation KIND below is a fixture number. The engine ships no kind for
 * escalation requests on purpose (`expectedKind` is the host's choice), so the
 * tests pin the folding rules, not a guessed wire contract.
 */
import { describe, expect, it } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import {
  buildCourtAuditEventTemplate,
  COURT_AUDIT_KIND,
  type CourtAuditHead,
} from '@/baofund/court-core/courtAudit';
import {
  buildCourtEscalationRequest,
  courtEscalationRequestSignedContent,
} from '@/baofund/court-core/courtEscalationRequest';
import {
  foldAuditChain,
  foldCaseLane,
  normaliseCasePolicy,
  type LaneEvent,
} from './caseLane';

const KIND = 39_020;
const CASE = 'a'.repeat(64);
const OTHER_CASE = 'b'.repeat(64);
const CHAIN = 'e'.repeat(64);
const NOW = 1_700_000_000;

const SK = generateSecretKey();
const PUB = getPublicKey(SK);
const OTHER_SK = generateSecretKey();
const OTHER_PUB = getPublicKey(OTHER_SK);

interface RequestOverrides {
  caseId?: string;
  round?: number;
  challengerPubkey?: string;
  bondTxid?: string;
  bondProofHash?: string;
  roundBondProofHash?: string | null;
  signedAtSec?: number;
  concession?: boolean;
  kind?: number;
  sk?: Uint8Array;
}

/** Build + sign one escalation request event exactly the way a host would. */
function signRequest(overrides: RequestOverrides = {}): LaneEvent {
  const draft = buildCourtEscalationRequest({
    caseId: overrides.caseId ?? CASE,
    round: overrides.round ?? 1,
    challengerPubkey: overrides.challengerPubkey ?? PUB,
    bondTxid: overrides.bondTxid ?? '1'.repeat(64),
    bondProofHash: overrides.bondProofHash ?? '2'.repeat(64),
    roundBondProofHash:
      overrides.roundBondProofHash === undefined ? '3'.repeat(64) : overrides.roundBondProofHash,
    eventId: '0'.repeat(64),
    signedAtSec: overrides.signedAtSec ?? NOW,
    concession: overrides.concession ?? false,
  });
  const content = courtEscalationRequestSignedContent(draft);
  const signed = finalizeEvent(
    { kind: overrides.kind ?? KIND, created_at: draft.signedAtSec, tags: [], content },
    overrides.sk ?? SK,
  );
  return signed as unknown as LaneEvent;
}

/** Sign an arbitrary content string (for malformed/oversized cases). */
function signContent(content: string, kind = KIND, createdAt = NOW): LaneEvent {
  const signed = finalizeEvent({ kind, created_at: createdAt, tags: [], content }, SK);
  return signed as unknown as LaneEvent;
}

function lane(events: LaneEvent[], policy: Parameters<typeof foldCaseLane>[0]['policy'] = {}) {
  return foldCaseLane({ caseId: CASE, expectedKind: KIND, events, policy });
}

describe('foldCaseLane - verification gates', () => {
  it('drops an event whose signature does not verify', () => {
    const event = signRequest();
    const forged: LaneEvent = { ...event, sig: '0'.repeat(128) };
    const view = lane([forged]);
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'unverified' });
  });

  it('drops a request whose challengerPubkey is not the event author', () => {
    const event = signRequest({ challengerPubkey: OTHER_PUB });
    const view = lane([event]);
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'unbound' });
  });

  it('drops a request signed at another time than it claims', () => {
    const draft = buildCourtEscalationRequest({
      caseId: CASE,
      round: 1,
      challengerPubkey: PUB,
      bondTxid: '1'.repeat(64),
      bondProofHash: '2'.repeat(64),
      roundBondProofHash: '3'.repeat(64),
      eventId: '0'.repeat(64),
      signedAtSec: NOW,
    });
    const content = courtEscalationRequestSignedContent(draft);
    // Signed a minute later than the body claims.
    const event = signContent(content, KIND, NOW + 60);
    const view = lane([event]);
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'unbound' });
  });

  it('drops a request for another case', () => {
    const event = signRequest({ caseId: OTHER_CASE });
    const view = lane([event]);
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'wrong-case' });
  });

  it('drops an event of another kind', () => {
    const event = signRequest({ kind: KIND + 1 });
    const view = lane([event]);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'wrong-kind' });
  });

  it('refuses an oversized event before parsing it', () => {
    const event = signContent('x'.repeat(70_000));
    const view = lane([event]);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'oversized' });
  });

  it('refuses a request naming a round outside the ladder', () => {
    const valid = JSON.parse(courtEscalationRequestSignedContent(buildCourtEscalationRequest({
      caseId: CASE,
      round: 1,
      challengerPubkey: PUB,
      bondTxid: '1'.repeat(64),
      bondProofHash: '2'.repeat(64),
      roundBondProofHash: '3'.repeat(64),
      eventId: '0'.repeat(64),
      signedAtSec: NOW,
    }))) as Record<string, unknown>;
    const event = signContent(JSON.stringify({ ...valid, round: 6 }));
    const view = lane([event]);
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'malformed' });
  });

  it('never throws on a non-JSON body', () => {
    const event = signContent('{not json');
    expect(() => lane([event])).not.toThrow();
    expect(lane([event]).refusals).toContainEqual({ eventId: event.id, reason: 'malformed' });
  });
});

describe('foldCaseLane - concessions and rounds', () => {
  it('records a concession as a concession, never as an escalation', () => {
    const event = signRequest({ concession: true, roundBondProofHash: null });
    const view = lane([event], { requireRoundBond: true });
    expect(view.concessions).toHaveLength(1);
    expect(view.concessions[0]?.resolvedRound).toBe(1);
    expect(view.escalations).toHaveLength(0);
    // A concession opens no rung, so it must not advance the ladder.
    expect(view.latestRound).toBe(0);
  });

  it('opens round request.round + 1, matching the machine record', () => {
    const view = lane([signRequest({ round: 2 })]);
    expect(view.escalations[0]?.resolvedRound).toBe(2);
    expect(view.escalations[0]?.openedRound).toBe(3);
    expect(view.latestRound).toBe(3);
  });
});

describe('foldCaseLane - per-round bond (strict policy)', () => {
  it('refuses a missing per-round witness on a strict case', () => {
    const event = signRequest({ roundBondProofHash: null });
    const view = lane([event], { requireRoundBond: true, hostEscalation: false });
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({ eventId: event.id, reason: 'missing-round-bond' });
  });

  it('allows a missing witness on a strict case only under break-glass host escalation', () => {
    const event = signRequest({ roundBondProofHash: null });
    const view = lane([event], { requireRoundBond: true, hostEscalation: true });
    expect(view.escalations).toHaveLength(1);
    expect(view.escalations[0]?.perRoundWitness).toBe('legacy');
  });

  it('refuses a per-round witness that relabels the membership bond', () => {
    const bond = '2'.repeat(64);
    const event = signRequest({ bondProofHash: bond, roundBondProofHash: bond });
    const view = lane([event], { requireRoundBond: true });
    expect(view.escalations).toHaveLength(0);
    expect(view.refusals).toContainEqual({
      eventId: event.id,
      reason: 'membership-bond-relabelled',
    });
  });

  it("refuses a witness that relabels ANOTHER challenger's membership bond", () => {
    const otherBond = '9'.repeat(64);
    const first = signRequest({ round: 1, bondProofHash: otherBond, roundBondProofHash: '4'.repeat(64) });
    const second = signRequest({
      round: 2,
      bondProofHash: '5'.repeat(64),
      roundBondProofHash: otherBond,
      signedAtSec: NOW + 10,
    });
    const view = lane([first, second], { requireRoundBond: true });
    expect(view.escalations).toHaveLength(1);
    expect(view.refusals).toContainEqual({
      eventId: second.id,
      reason: 'membership-bond-relabelled',
    });
  });

  it('refuses a per-round witness already consumed by an earlier round', () => {
    const witness = '6'.repeat(64);
    const first = signRequest({ round: 1, roundBondProofHash: witness, signedAtSec: NOW });
    const second = signRequest({ round: 2, roundBondProofHash: witness, signedAtSec: NOW + 10 });
    const view = lane([first, second], { requireRoundBond: true });
    expect(view.escalations.map((row) => row.openedRound)).toEqual([2]);
    expect(view.refusals).toContainEqual({ eventId: second.id, reason: 'reused-round-bond' });
  });

  it('accepts an undeclared case with no witness as legacy, without claiming "not strict"', () => {
    const view = lane([signRequest({ roundBondProofHash: null })]);
    expect(view.strict).toBeNull();
    expect(view.escalations[0]?.perRoundWitness).toBe('legacy');
  });

  it('accepts a fresh witness on a legacy case and records it as fresh', () => {
    const view = lane([signRequest()], { requireRoundBond: false });
    expect(view.strict).toBe(false);
    expect(view.escalations[0]?.perRoundWitness).toBe('fresh');
  });

  it('is order-independent: the same witness is refused whichever event arrives first', () => {
    const witness = '7'.repeat(64);
    const later = signRequest({ round: 1, roundBondProofHash: witness, signedAtSec: NOW + 20 });
    const earlier = signRequest({ round: 2, roundBondProofHash: witness, signedAtSec: NOW + 10 });
    const a = lane([later, earlier], { requireRoundBond: true });
    const b = lane([earlier, later], { requireRoundBond: true });
    expect(a.escalations).toHaveLength(1);
    expect(b.escalations).toHaveLength(1);
    // Deterministic: the earliest created_at keeps the witness.
    expect(a.escalations[0]?.eventId).toBe(earlier.id);
    expect(b.escalations[0]?.eventId).toBe(earlier.id);
  });
});

describe('foldCaseLane - ladder bond table', () => {
  it('prices the protocol ceiling from the eager schedule', () => {
    const view = lane([]);
    expect(view.bond.cappedBy).toBe('protocol');
    expect(view.bond.rounds.map((row) => row.round)).toEqual([1, 2, 3, 4, 5]);
    expect(view.bond.rounds.map((row) => row.roundMultiple)).toEqual([3, 9, 27, 81, 243]);
    expect(view.bond.rounds.map((row) => row.cumulativeMultiple)).toEqual([4, 13, 40, 121, 364]);
    expect(view.bond.baseSats).toBeNull();
  });

  it('stops at a declared case cap', () => {
    const view = lane([], { maxLadderRounds: 2 });
    expect(view.bond.cappedBy).toBe('case');
    expect(view.bond.rounds.map((row) => row.cumulativeMultiple)).toEqual([4, 13]);
  });

  it('carries a supplied base bond without inventing one', () => {
    expect(lane([], { maxLadderRounds: 1 }, ).bond.baseSats).toBeNull();
    expect(
      foldCaseLane({ caseId: CASE, expectedKind: KIND, events: [], baseBondSats: 10_000 }).bond.baseSats,
    ).toBe(10_000);
  });

  it('refuses a base bond that is not a positive safe integer', () => {
    for (const bad of [0, -5, 1.5, Number.NaN]) {
      const view = foldCaseLane({
        caseId: CASE,
        expectedKind: KIND,
        events: [],
        baseBondSats: bad,
      });
      expect(view.bond.baseSats, String(bad)).toBeNull();
    }
  });
});

describe('normaliseCasePolicy', () => {
  it('maps every undeclared field to null, never to false', () => {
    expect(normaliseCasePolicy()).toEqual({
      maxLadderRounds: null,
      requireRoundBond: null,
      hostEscalation: null,
      confirmQuorum: null,
      rosterSize: null,
    });
  });

  it('clamps a ladder cap outside 1..5 to "not declared"', () => {
    expect(normaliseCasePolicy({ maxLadderRounds: 0 }).maxLadderRounds).toBeNull();
    expect(normaliseCasePolicy({ maxLadderRounds: 9 }).maxLadderRounds).toBeNull();
    expect(normaliseCasePolicy({ maxLadderRounds: 5 }).maxLadderRounds).toBe(5);
  });

  it('refuses non-integer quorum / roster values', () => {
    expect(normaliseCasePolicy({ confirmQuorum: 2.5 }).confirmQuorum).toBeNull();
    expect(normaliseCasePolicy({ rosterSize: -1 }).rosterSize).toBeNull();
    expect(normaliseCasePolicy({ rosterSize: 5 }).rosterSize).toBe(5);
  });
});

/* -------------------------------------------------------------------------- */
/* Audit chain                                                                 */
/* -------------------------------------------------------------------------- */

function buildChain(count: number, chainId = CHAIN, sk = SK): LaneEvent[] {
  const events: LaneEvent[] = [];
  let head: CourtAuditHead | null = null;
  for (let i = 1; i <= count; i += 1) {
    const timestamp = NOW + i;
    const template = buildCourtAuditEventTemplate(
      { action: `action-${i}`, subject: 'case-subject', details: { i } },
      chainId,
      head,
      timestamp,
    );
    const signed = finalizeEvent(template, sk);
    events.push(signed as unknown as LaneEvent);
    head = { chainId, sequence: i, hash: signed.id, timestamp };
  }
  return events;
}

describe('foldAuditChain - configured', () => {
  it('verifies a complete chain and exposes its head and actions', () => {
    const view = foldAuditChain({ events: buildChain(3), allowedSigners: [PUB] });
    expect(view.configured).toBe(true);
    expect(view.verified).toBe(true);
    expect(view.error).toBeNull();
    expect(view.length).toBe(3);
    expect(view.head?.sequence).toBe(3);
    expect(view.chainId).toBe(CHAIN);
    expect(view.actions.map((row) => row.action)).toEqual(['action-1', 'action-2', 'action-3']);
  });

  it('verifies out-of-order delivery by sorting on seq', () => {
    const view = foldAuditChain({
      events: [...buildChain(3)].reverse(),
      allowedSigners: [PUB],
    });
    expect(view.verified).toBe(true);
    expect(view.head?.sequence).toBe(3);
  });

  it('reports a broken link instead of a green state', () => {
    const [first] = buildChain(1);
    const wrongHead: CourtAuditHead = {
      chainId: CHAIN,
      sequence: 1,
      hash: 'f'.repeat(64),
      timestamp: NOW + 1,
    };
    const template = buildCourtAuditEventTemplate(
      { action: 'second', subject: 'case-subject' },
      CHAIN,
      wrongHead,
      NOW + 2,
    );
    const second = finalizeEvent(template, SK) as unknown as LaneEvent;
    const view = foldAuditChain({ events: [first!, second], allowedSigners: [PUB] });
    expect(view.verified).toBe(false);
    expect(view.error).toBe('broken_link');
  });

  it('refuses a chain signed by a key outside the pin', () => {
    const view = foldAuditChain({
      events: buildChain(2, CHAIN, OTHER_SK),
      allowedSigners: [PUB],
    });
    expect(view.verified).toBe(false);
    expect(view.error).toBe('signer_not_allowed');
  });

  it('refuses a duplicated sequence number', () => {
    const a = buildChain(1)[0]!;
    const b = buildChain(1)[0]!;
    const view = foldAuditChain({ events: [a, b], allowedSigners: [PUB] });
    expect(view.verified).toBe(false);
    expect(view.error).toBe('sequence_gap');
  });

  it('honours a pinned chain id and ignores other chains', () => {
    const own = buildChain(2);
    const foreign = buildChain(2, 'd'.repeat(64));
    const view = foldAuditChain({
      events: [...own, ...foreign],
      allowedSigners: [PUB],
      expectedChainId: CHAIN,
    });
    expect(view.verified).toBe(true);
    expect(view.chainCount).toBe(1);
    expect(view.chainId).toBe(CHAIN);
    expect(view.length).toBe(2);
  });

  it('is empty but honest when nothing is observed', () => {
    const view = foldAuditChain({ events: [], allowedSigners: [PUB] });
    expect(view).toMatchObject({
      configured: true,
      verified: true,
      length: 0,
      head: null,
      error: null,
      rejected: 0,
    });
  });

  it('refuses an oversized kind-39009 event rather than claiming a verified chain', () => {
    const oversized = signContent('x'.repeat(70_000), COURT_AUDIT_KIND);
    const view = foldAuditChain({ events: [oversized], allowedSigners: [PUB] });
    expect(view.verified).toBe(false);
    expect(view.error).toBe('malformed');
    expect(view.rejected).toBe(1);
  });

  it('ignores unrelated kinds entirely', () => {
    const view = foldAuditChain({ events: [signRequest()], allowedSigners: [PUB] });
    expect(view.rejected).toBe(0);
    expect(view.length).toBe(0);
  });
});

describe('foldAuditChain - not configured', () => {
  it('never reports a verified chain without a pinned signer', () => {
    const view = foldAuditChain({ events: buildChain(3), allowedSigners: [] });
    expect(view.configured).toBe(false);
    expect(view.verified).toBe(false);
    expect(view.length).toBe(0);
    expect(view.error).toBeNull();
  });

  it('drops malformed signer entries instead of widening the pin', () => {
    const view = foldAuditChain({
      events: buildChain(1),
      allowedSigners: ['not-a-key', '', PUB.toUpperCase()],
    });
    // The uppercase duplicate of the real signer is the only usable entry.
    expect(view.configured).toBe(true);
    expect(view.verified).toBe(true);
  });
});
