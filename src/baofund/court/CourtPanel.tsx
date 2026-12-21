/**
 * CourtPanel - S4 (juror candidacy) + S5 (court inbox) GUI
 * (COURT-GUI-WIRING-DESIGN.md §2 S4/S5).
 *
 * Placement (S4 round-3 review): a SECONDARY nav item, not a top-level tab -
 * court activity is contextual for donors and episodic for jurors. The panel
 * contains:
 *   - the first-run explainer (what bonds are for + the slashing table, from
 *     vendor/frost-court/escrow.ts ALPHA_* constants - never hand-copied);
 *   - open disputes with a per-dispute candidacy action (kind 39001 via the
 *     vendor builder; bond preview = calculateBondAmount(marketVolume, round));
 *   - my candidacies (verified fold of my own 39001 events + NIP-09 retract);
 *   - the court inbox (S5): kind-1059 gift wraps addressed to me, ingested
 *     into the engine's createCourtInbox and drained with the app's NIP-60
 *     signer (seed/passkey/NIP-07-with-nip44). Signer-less methods see the
 *     wraps as "locked" - an honest degradation, never a fake decrypt.
 *   - the v0.18.1 lane (CONFIG-gated, read-only): the challenger ladder bond
 *     schedule (multiples of b0, from the vendored ladder economics), the
 *     observed case policy, verified escalation requests and the signed
 *     kind-39009 audit chain. With no host wire contract this build shows
 *     "not configured"; it never invents a kind, a policy tag or a chain id.
 *     There is deliberately no publish/escalate path here.
 *   - the audit HEAD ANCHOR (kind 31337): the host keeps the full chain in
 *     Postgres and publishes a signed head receipt on the relay. This panel
 *     verifies the receipt and independently verifies the full chain through
 *     the host's read-only audit-chain API (hash links always, signatures too
 *     when the host publishes event bodies).
 *
 * Publishing/decrypting never touches key material here: everything goes
 * through the caller-provided signer (same rule as OpenDisputeModal).
 */
import React from 'react';
import { finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from '@noble/curves/utils.js';
import {
  BAO_COURT_JUROR_CANDIDACY_KIND,
  BAO_COURT_VOTE_COMMIT_KIND,
  BAO_COURT_VOTE_REVEAL_KIND,
  BAO_COURT_SELECTION_KIND,
  buildJurorCandidacyEvent,
  parseJurorCandidacyEvent,
} from '@/baofund/court-core/events.js';
import {
  calculateBondAmount,
  ALPHA_INCOHERENT,
  ALPHA_NON_REVEAL,
  ALPHA_DOUBLE_VOTE,
} from '@/baofund/court-core/escrow.js';
import { createCourtInbox, COURT_GIFT_WRAP_KIND } from '@/baofund/court-core/courtInbox.js';
import type { CourtEventSigner } from '@/baofund/court-core/courtSigner.js';
import type { Nip60Signer } from '../wallet/nip60/identity.js';
import {
  foldVotes,
  revealWindow,
  commitTemplate,
  revealTemplate,
  type VoteView,
  type CourtEvent,
} from '../lib/court/jurorVote.js';
import { parseSelectionEvent } from '@/baofund/court-core/events.js';
import {
  appealWindowCopy,
  disputeLabel,
  disputeTransitionCopy,
  isTestDispute,
  type CampaignNameSource,
} from '../lib/court/disputeCopy';
import { COURT_AUDIT_KIND } from '@/baofund/court-core/courtAudit.js';
import { disputeAuthorIsChallenger } from '../lib/court/disputeAuthorship';
import { confirmSupermajority } from '@/baofund/court-core/confirmationMachineCore.js';
import {
  escalationCaseId,
  foldAuditChain,
  foldCaseLane,
  ladderBondTable,
  MAX_AUDIT_ENTRIES,
  MAX_LANE_EVENTS,
  type AuditChainView,
  type CaseLaneView,
  type LaneEvent,
} from '../lib/court/caseLane';
import {
  courtAuditChainId,
  courtAuditSigners,
  courtEscalationKind,
} from '../lib/court/courtLaneConfig';
import { getFundNetwork, subscribeFundNetwork } from '../lib/fundNetworkStore';
import { useCourtAuditAnchors } from '@/hooks/useCourtAuditAnchors';
import type { CourtAuditAnchorView } from '../lib/court/courtAuditAnchor';
import {
  verifyCourtAuditChainFromHost,
  type CourtAuditHostVerification,
} from '../lib/court/courtAuditHostApi';
import type { BaoNetworkId } from '@/lib/baoNetwork';
import './court.css';

const COURT_KIND_DISPUTE = 38025;

/**
 * Relay read state. An empty map/list is NOT evidence of "nothing on the
 * relay": the socket may still be connecting, may have failed, or may not
 * have sent EOSE yet. Every empty-state claim below is gated on this.
 */
type CourtRelayState = 'connecting' | 'online' | 'error';

/** Module-level clock: keeps Date.now out of component scope (react-hooks
 *  purity lint) - handlers call this at event time, never render time. */
function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export interface CourtPanelProps {
  /** Viewing user's pubkey (lowercase hex); null when signed out. */
  myPubkey: string | null;
  /** Full NIP-60 signer (needed for inbox drain + event signing). Null for
   *  NIP-07-without-nip44 / guest - the panel degrades honestly. */
  nip60Signer: Nip60Signer | null;
  /** Fallback event signer for candidacy publish when no NIP-60 signer.
   *  Returns the FULL signed event (id/pubkey/sig + kind/created_at/tags/content). */
  signEvent: ((t: { kind: number; created_at: number; tags: string[][]; content: string }) => Promise<{ id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string }>) | null;
  /** The fund's public relay (candidacies + disputes are PUBLIC court data). */
  relayUrl: string;
  /** Feed cards: escrow ref → campaign title, so disputes read as names. */
  campaigns?: ReadonlyArray<CampaignNameSource>;
}

interface DisputeRow {
  eventId: string;
  escrowId: string;
  milestone: string;
  /** Protocol verbs from the dispute event (`refund` / `released`). */
  original: string | null;
  proposed: string | null;
  /** Appeal-window deadline (unix seconds) from the event's `deadline` tag. */
  deadline: number | null;
  publisher: string;
  createdAt: number;
}

interface CandidacyRow {
  eventId: string;
  disputeId: string;
  bondAmountSats: number;
  createdAt: number;
}

interface InboxRow {
  wrapId: string;
  /** LOCAL sighting time (unix seconds) - when this client first observed it. */
  firstSeen: number;
  /** The wrap's own `created_at` (sender clock), kept for the tooltip. */
  senderCreatedAt: number;
  relays: readonly string[];
}

/** Event → viewer-rumor shape check for dispute rows (round-1 rule: the
 *  dispute fold's parse already verifies signatures in disputeStatus.ts). */
function toRow(e: { id: string; pubkey: string; created_at: number; tags: string[][] }): DisputeRow | null {
  // Discovery has no escrow party record, so it enforces the one authorship
  // relation the signed event itself carries: the author must be the
  // `challenger` it names. A third party cannot file an "open dispute" about
  // another escrow. The fold remains the authority for actual party membership.
  if (!disputeAuthorIsChallenger(e)) return null;
  const escrow = e.tags.find((t) => t[0] === 'market')?.[1]
    ?? e.tags.find((t) => t[0] === 'escrow')?.[1];
  if (!escrow) return null;
  const milestone = e.tags.find((t) => t[0] === 'milestone')?.[1] ?? escrow;
  const original = e.tags.find((t) => t[0] === 'original')?.[1] ?? null;
  const proposed = e.tags.find((t) => t[0] === 'proposed')?.[1] ?? null;
  const rawDeadline = Number(e.tags.find((t) => t[0] === 'deadline')?.[1] ?? 0);
  return {
    eventId: e.id,
    escrowId: escrow,
    milestone,
    original,
    proposed,
    deadline: Number.isSafeInteger(rawDeadline) && rawDeadline > 0 ? rawDeadline : null,
    publisher: e.pubkey,
    createdAt: e.created_at,
  };
}

export function CourtPanel(props: CourtPanelProps): React.ReactElement {
  const { myPubkey, nip60Signer, signEvent, relayUrl, campaigns = [] } = props;
  const [disputes, setDisputes] = React.useState<Map<string, DisputeRow>>(new Map());
  const [candidacies, setCandidacies] = React.useState<Map<string, CandidacyRow>>(new Map());
  const [inbox, setInbox] = React.useState<InboxRow[]>([]);
  const [status, setStatus] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  // Connection/backfill state for the public relay subscription. `synced` is
  // set only on EOSE: before that, "no disputes" would be a guess.
  const [relayState, setRelayState] = React.useState<CourtRelayState>('connecting');
  const [synced, setSynced] = React.useState(false);
  const [round, setRound] = React.useState(1);
  const [marketVolume, setMarketVolume] = React.useState(200_000);
  // ── S6 state: vote events per dispute + the selected dispute + vote draft ──
  const [voteEvents, setVoteEvents] = React.useState<Map<string, CourtEvent[]>>(new Map());
  const [voteDisputeId, setVoteDisputeId] = React.useState<string | null>(null);
  const [voteOutcome, setVoteOutcome] = React.useState<'challenger' | 'respondent'>('challenger');
  // Per-dispute juror roster (pubkey → idx) and threshold. A global
  // threshold/idx was wrong: any selection event changed every dispute, and
  // the roster index was never read, so a first-time juror could never vote.
  const [selectionByIdx, setSelectionByIdx] = React.useState<Map<string, Map<string, number>>>(new Map());
  const [thresholds, setThresholds] = React.useState<Map<string, number>>(new Map());
  // ── v0.18.1 lane state: escalation requests + the signed audit chain ──
  // Both are CONFIG-gated. With no wire contract in this build there is no
  // filter and no subscription, and the panel says "not configured" instead of
  // reporting "0 escalations" for a lane it never asked about.
  const escalationKind = React.useMemo(() => courtEscalationKind(), []);
  const auditSigners = React.useMemo(() => courtAuditSigners(), []);
  const auditChainId = React.useMemo(() => courtAuditChainId(), []);
  const [escalationEvents, setEscalationEvents] = React.useState<LaneEvent[]>([]);
  const [auditEvents, setAuditEvents] = React.useState<LaneEvent[]>([]);
  // My local commit store: salt AND the committed outcome. Losing either
  // forfeits the bond (α=1.0 non-reveal / hash mismatch); a legacy bare-salt
  // record is migrated structurally (outcome null → live select fallback).
  const saltKey = (disputeId: string) => `bao.court.salt.${disputeId}`;
  const saveCommit = (disputeId: string, commit: { salt: string; outcome: 'challenger' | 'respondent' }) => {
    try { window.localStorage.setItem(saltKey(disputeId), JSON.stringify({ v: 1, ...commit })); } catch { /* private mode */ }
  };
  const loadCommit = (disputeId: string): { salt: string; outcome: 'challenger' | 'respondent' | null } | null => {
    try {
      const raw = window.localStorage.getItem(saltKey(disputeId));
      if (!raw) return null;
      if (/^[0-9a-f]{64}$/.test(raw)) return { salt: raw, outcome: null };
      const parsed = JSON.parse(raw) as { salt?: unknown; outcome?: unknown };
      if (typeof parsed?.salt !== 'string' || !/^[0-9a-f]{64}$/.test(parsed.salt)) return null;
      const outcome = parsed.outcome === 'challenger' || parsed.outcome === 'respondent' ? parsed.outcome : null;
      return { salt: parsed.salt, outcome };
    } catch {
      return null;
    }
  };
  const [explainerSeen, setExplainerSeen] = React.useState(() => {
    try { return window.localStorage.getItem('bao.court.explainer') === '1'; } catch { return false; }
  });
  // Human-readable rows: a slow clock for the appeal-window countdown, and the
  // testing-phase filter (e2e/probe disputes are hidden unless toggled on).
  const [now, setNow] = React.useState(() => nowSeconds());
  React.useEffect(() => {
    const iv = setInterval(() => setNow(nowSeconds()), 30_000);
    return () => clearInterval(iv);
  }, []);
  const [showTests, setShowTests] = React.useState(() => {
    try { return window.localStorage.getItem('bao.court.showTests') === '1'; } catch { return false; }
  });
  const toggleShowTests = () => setShowTests((v) => {
    const next = !v;
    try { window.localStorage.setItem('bao.court.showTests', next ? '1' : '0'); } catch { /* private mode */ }
    return next;
  });
  const disputeRows = React.useMemo(
    () => [...disputes.values()].sort((a, b) => b.createdAt - a.createdAt),
    [disputes],
  );
  const visibleDisputes = React.useMemo(
    () => (showTests ? disputeRows : disputeRows.filter((d) => !isTestDispute(d.escrowId))),
    [disputeRows, showTests],
  );
  const hiddenTestCount = disputeRows.length - visibleDisputes.length;
  const labelFor = React.useCallback(
    (d: DisputeRow) => disputeLabel(d.escrowId, campaigns),
    [campaigns],
  );
  const inboxRef = React.useRef<ReturnType<typeof createCourtInbox> | null>(null);
  React.useEffect(() => {
    if (!myPubkey) { inboxRef.current = null; return; }
    try { inboxRef.current = createCourtInbox({ myPubkey }); } catch { inboxRef.current = null; }
    return () => { inboxRef.current = null; };
  }, [myPubkey]);

  const previewBond = React.useMemo(() => {
    try { return calculateBondAmount(marketVolume, round); } catch { return null; }
  }, [marketVolume, round]);

  // ── v0.18.1 lane folds (pure; no reducer is ever run here) ──
  // Grouping by case is untrusted bookkeeping - the fold re-verifies and
  // re-binds every event, so a forged caseId can only file an event under a
  // case whose fold then refuses it.
  const laneEventsByCase = React.useMemo(() => {
    const byCase = new Map<string, LaneEvent[]>();
    if (escalationKind === null) return byCase;
    for (const event of escalationEvents) {
      const caseId = escalationCaseId(event);
      if (!caseId) continue;
      const list = byCase.get(caseId);
      if (list) list.push(event);
      else byCase.set(caseId, [event]);
    }
    return byCase;
  }, [escalationEvents, escalationKind]);

  const lanes = React.useMemo(() => {
    const byCase = new Map<string, CaseLaneView>();
    if (escalationKind === null) return byCase;
    for (const [caseId, events] of laneEventsByCase) {
      byCase.set(caseId, foldCaseLane({
        caseId,
        expectedKind: escalationKind,
        events,
        policy: { rosterSize: thresholds.get(caseId) ?? null },
      }));
    }
    return byCase;
  }, [escalationKind, laneEventsByCase, thresholds]);

  const laneFor = React.useCallback(
    (d: DisputeRow): CaseLaneView =>
      lanes.get(d.eventId) ?? foldCaseLane({
        caseId: d.eventId,
        // Nothing observes escalations without a kind, and an empty event list
        // folds to the bond/policy reference either way.
        expectedKind: escalationKind ?? 0,
        events: [],
        policy: { rosterSize: thresholds.get(d.eventId) ?? null },
      }),
    [lanes, escalationKind, thresholds],
  );

  const audit = React.useMemo(
    () => foldAuditChain({
      events: auditEvents,
      allowedSigners: auditSigners,
      expectedChainId: auditChainId,
    }),
    [auditEvents, auditSigners, auditChainId],
  );

  // The published receipt: the host keeps the full chain and publishes a signed
  // head anchor on the relay, plus the chain itself through its read-only
  // audit-chain API. The universe switch is read from the fund store so the
  // anchor and API follow the same demo|testnet choice as the panel's relay.
  const network = React.useSyncExternalStore(subscribeFundNetwork, getFundNetwork);
  const anchor = useCourtAuditAnchors(network);

  // The reference ladder schedule. The case challenge bond b0 is not published
  // in an escalation request (a hash and a txid, never an amount), so the table
  // is multiples only - and every case may declare a lower cap than the ceiling.
  const ladderReference = React.useMemo(() => ladderBondTable(), []);

  // ── Relay subscribe: disputes (public), my candidacies, my gift wraps ──
  React.useEffect(() => {
    if (!relayUrl) return;
    // One relay per universe: a switch must not leave the other deployment's
    // disputes/inbox on screen while the new query is in flight.
    setDisputes(new Map());
    setCandidacies(new Map());
    setInbox([]);
    setVoteEvents(new Map());
    setSelectionByIdx(new Map());
    setThresholds(new Map());
    setEscalationEvents([]);
    setAuditEvents([]);
    setRelayState('connecting');
    setSynced(false);
    let ws: WebSocket | null = null;
    let closed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const filters: unknown[] = [
      { kinds: [COURT_KIND_DISPUTE], limit: 50 },
    ];
    if (myPubkey) {
      filters.push({ kinds: [BAO_COURT_JUROR_CANDIDACY_KIND], authors: [myPubkey], limit: 50 });
      filters.push({ kinds: [COURT_GIFT_WRAP_KIND], '#p': [myPubkey], limit: 50 });
    }
    // S6: the vendor dispute id (39025 id) drives the vote query; all public.
    filters.push({ kinds: [BAO_COURT_VOTE_COMMIT_KIND, BAO_COURT_VOTE_REVEAL_KIND], limit: 200 });
    filters.push({ kinds: [BAO_COURT_SELECTION_KIND], limit: 50 });
    // v0.18.1 lane: only asked for when this build actually has a contract for
    // it. No kind -> no filter -> the UI shows "not configured", never a zero.
    if (escalationKind !== null) {
      filters.push({ kinds: [escalationKind], limit: MAX_LANE_EVENTS });
    }
    if (auditSigners.length > 0) {
      filters.push({ kinds: [COURT_AUDIT_KIND], authors: [...auditSigners], limit: MAX_AUDIT_ENTRIES });
    }
    const open = () => {
      if (closed) return;
      try { ws = new WebSocket(relayUrl); } catch { schedule(); return; }
      ws.onopen = () => {
        attempt = 0;
        if (!closed) setRelayState('online');
        try { ws?.send(JSON.stringify(['REQ', 'court-s4', ...filters])); } catch { /* retry via onclose */ }
      };
      ws.onmessage = (m) => {
        let msg: unknown;
        try { msg = JSON.parse(String(m.data)); } catch { return; }
        if (!Array.isArray(msg)) return;
        // EOSE is the relay's "backfill finished" signal. Until it arrives the
        // empty list is just "not read yet", never "no disputes".
        if (msg[0] === 'EOSE') {
          if (!closed) {
            setSynced(true);
            setRelayState('online');
          }
          return;
        }
        if (msg[0] !== 'EVENT') return;
        const ev = msg[2] as { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string } | undefined;
        // Raw WebSocket ingress: verify the signature before folding. A
        // hostile relay could otherwise inject forged disputes/selections
        // that the panel rendered with campaign names and thresholds.
        if (!ev || !verifyEvent(ev as never)) return;
        if (escalationKind !== null && ev.kind === escalationKind) {
          setEscalationEvents((p) => (
            p.some((x) => x.id === ev.id) || p.length >= MAX_LANE_EVENTS ? p : [...p, ev as LaneEvent]
          ));
        } else if (auditSigners.length > 0 && ev.kind === COURT_AUDIT_KIND) {
          setAuditEvents((p) => (
            p.some((x) => x.id === ev.id) || p.length >= MAX_AUDIT_ENTRIES ? p : [...p, ev as LaneEvent]
          ));
        } else if (ev.kind === COURT_KIND_DISPUTE) {
          const row = toRow(ev);
          if (row) setDisputes((p) => new Map(p).set(ev.id, row));
        } else if (ev.kind === BAO_COURT_VOTE_COMMIT_KIND || ev.kind === BAO_COURT_VOTE_REVEAL_KIND) {
          const d = ev.tags.find((t) => t[0] === 'dispute')?.[1] ?? '';
          if (d) setVoteEvents((p) => { const n = new Map(p); n.set(d, [...(n.get(d) ?? []), ev as CourtEvent]); return n; });
        } else if (ev.kind === BAO_COURT_SELECTION_KIND) {
          const sel = parseSelectionEvent(ev as never);
          if (sel) {
            const idxByPubkey = new Map(sel.selected.map((j) => [j.pubkey.toLowerCase(), j.idx]));
            setSelectionByIdx((p) => new Map(p).set(sel.disputeId, idxByPubkey));
            setThresholds((p) => new Map(p).set(sel.disputeId, sel.selected.length));
          }
        } else if (myPubkey && ev.kind === BAO_COURT_JUROR_CANDIDACY_KIND && ev.pubkey === myPubkey) {
          const prof = parseJurorCandidacyEvent(ev);
          if (prof) {
            const dispute = ev.tags.find((t) => t[0] === 'd')?.[1] ?? '';
            const bond = Number(ev.tags.find((t) => t[0] === 'bond')?.[1] ?? 0);
            setCandidacies((p) => new Map(p).set(ev.id, { eventId: ev.id, disputeId: dispute, bondAmountSats: bond, createdAt: ev.created_at }));
          }
        } else if (myPubkey && ev.kind === COURT_GIFT_WRAP_KIND) {
          const relayHost = (() => { try { return new URL(relayUrl).host; } catch { return relayUrl; } })();
          // The wrap's created_at is the SENDER's clock (a gift wrap's
          // timestamp is deliberately fuzzed by NIP-59). Show when THIS client
          // observed it instead, and keep the sender time in the tooltip.
          const observedAt = Math.floor(Date.now() / 1000);
          try {
            inboxRef.current?.ingest(ev, relayHost, observedAt);
          } catch { /* malformed wrap - never rendered */ }
          setInbox((prev) => {
            if (prev.some((r) => r.wrapId === ev.id)) return prev;
            return [...prev, {
              wrapId: ev.id,
              firstSeen: observedAt,
              senderCreatedAt: ev.created_at,
              relays: [relayHost],
            }].slice(-50);
          });
        }
      };
      ws.onerror = () => {
        // Reported only while the subscription is live: cleanup closes a
        // CONNECTING socket, and that abort is not a relay failure.
        if (!closed) setRelayState('error');
      };
      ws.onclose = () => { if (!closed) { setRelayState('error'); schedule(); } };
    };
    const schedule = () => {
      attempt = Math.min(attempt + 1, 6);
      retry = setTimeout(open, Math.min(30_000, 500 * 2 ** attempt));
    };
    open();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      try { ws?.send(JSON.stringify(['CLOSE', 'court-s4'])); } catch { /* already closed */ }
      ws?.close();
    };
  }, [relayUrl, myPubkey, escalationKind, auditSigners]);

  // ── Candidacy publish (kind 39001) ──
  const joinCandidacy = async (d: DisputeRow) => {
    if (!myPubkey || !signEvent) { setError('signing unavailable for this login method'); return; }
    if (!previewBond) { setError('invalid bond parameters'); return; }
    setError(null);
    try {
      const template = buildJurorCandidacyEvent({
        disputeId: d.eventId,
        marketId: d.escrowId,
        juror: {
          nostrPubkey: myPubkey,
          stakeCapacitySats: previewBond,
          stakeCommitment: { amountSats: previewBond, bondAddress: 'pending', status: 'pending' },
          wotScore: 50,
          categories: ['markets'],
          registeredAt: nowSeconds(),
        },
        bondAmountSats: previewBond,
        bondAddress: 'pending',
      });
      const signed = await signEvent(template);
      const ok = await sendToRelay(relayUrl, signed);
      setStatus(ok ? `You joined the jury pool for ${disputeLabel(d.escrowId, campaigns)} - bond preview ${previewBond.toLocaleString()} sats (the bond UTXO is verified before selection).` : 'Relay did not accept the candidacy in time - try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'publish failed');
    }
  };

  // ── NIP-09 retract of my candidacy ──
  const retractCandidacy = async (row: CandidacyRow) => {
    if (!myPubkey || !signEvent) return;
    try {
      const del = { kind: 5, created_at: nowSeconds(), tags: [['e', row.eventId]], content: 'retract juror candidacy' };
      const signed = await signEvent(del);
      const ok = await sendToRelay(relayUrl, signed);
      // A NIP-09 request the relay did not accept changes nothing: keep the
      // row and say so, instead of claiming a retraction that never happened.
      if (!ok) {
        setError('Relay did not accept the retraction in time - the candidacy is still live.');
        return;
      }
      setCandidacies((p) => { const n = new Map(p); n.delete(row.eventId); return n; });
      setStatus('Candidacy retracted (NIP-09 deletion request published).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'retract failed');
    }
  };

  // ── Inbox drain (S5): NIP-59 unwrap via the engine, signer-adapted ──
  const drainInbox = async () => {
    const ib = inboxRef.current;
    if (!ib || !nip60Signer) return;
    const courtSigner: CourtEventSigner = {
      getPublicKey: () => nip60Signer.pubkey,
      signEvent: (t) => nip60Signer.signEvent(t) as Promise<never> as Promise<Parameters<NonNullable<typeof nip60Signer.signEvent>>[0] extends never ? never : { id: string; pubkey: string; sig: string; kind: number; created_at: number; tags: string[][]; content: string }>,
      nip44Encrypt: (pk, pt) => nip60Signer.nip44Encrypt(pk, pt) as Promise<string>,
      nip44Decrypt: (pk, ct) => nip60Signer.nip44Decrypt(pk, ct) as Promise<string>,
    };
    try {
      const msgs = await ib.drain(courtSigner);
      setStatus(msgs.length ? `Inbox drained: ${msgs.length} verified court message(s).` : 'Inbox drained - no new verified court messages.');
    } catch (err) {
      setError(`inbox drain failed: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  };

  const ackWrap = (wrapId: string) => {
    setInbox((prev) => prev.filter((r) => r.wrapId !== wrapId));
  };

  return (
    <div className="court-panel" data-testid="court-panel">
      <h2 className="dispute-status-head">⚖ ₿AO Court</h2>
      <p style={{ margin: '0 0 0.5rem', fontSize: '0.75rem', color: 'var(--np-muted)' }} data-testid="court-legacy-note">
        Legacy flat-bond preview. The live court uses per-round bonds, strict
        confirmation and a signed audit chain. This console shows the ladder bond
        schedule, observed case policy and audit-chain status, but only reads an
        escalation lane when a host request kind is configured - and it never
        publishes an escalation.
      </p>

      {escalationKind === null && (
        <div
          className="court-lane-line court-lane-muted"
          data-testid="lane-not-configured"
          style={{ marginBottom: '0.5rem' }}
        >
          Escalation lane: not configured for this build (no host request kind).
          Nothing is observed here - this is not a claim that no escalation happened.
        </div>
      )}

      {!explainerSeen && (
        <div className="dispute-status-card" data-testid="court-explainer">
          <strong>What juror bonds are for.</strong> Jurors post a sat bond before
          being selected. If you reveal a vote that is incoherent with the verdict
          tally you lose {Math.round((1 - ALPHA_INCOHERENT) * 100)}% of it. Never
          revealing, or voting twice, forfeits {Math.round(ALPHA_NON_REVEAL * 100)}%
          (double-vote: {Math.round(ALPHA_DOUBLE_VOTE * 100)}%). Honest jurors get
          their bond back plus a share of the dispute fee.
          <div style={{ marginTop: '0.5rem' }}>
            <button type="button" className="dispute-btn" onClick={() => {
              setExplainerSeen(true);
              try { window.localStorage.setItem('bao.court.explainer', '1'); } catch { /* private mode */ }
            }}>Got it - show candidacy</button>
          </div>
        </div>
      )}

      {explainerSeen && (
        <div className="dispute-status-card">
          <div className="dispute-status-head"><strong>Juror candidacy</strong></div>
          <div className="dispute-status-phase">
            <label style={{ marginRight: '0.75rem' }}>
              Dispute size (sats){' '}
              <input type="number" min={0} step={10_000} value={marketVolume}
                onChange={(e) => setMarketVolume(Math.max(0, Number(e.target.value) || 0))}
                style={{ width: '9rem' }} />
            </label>
            <label>
              Appeal round{' '}
              <select value={round} onChange={(e) => setRound(Number(e.target.value))}>
                {[1, 2, 3].map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <div style={{ marginTop: '0.4rem' }} data-testid="bond-preview">
              {previewBond === null
                ? <span style={{ color: 'var(--np-accent)' }}>invalid bond parameters</span>
                : <>Legacy estimate: <strong>{previewBond.toLocaleString('en-US')} sats</strong> (5% of volume, ×2^{round - 1}, floor 10k)</>}
            </div>
            <div style={{ marginTop: '0.6rem' }} data-testid="ladder-bond-table">
              <strong>Challenger ladder bond</strong>{' '}
              <span style={{ color: 'var(--np-muted)' }}>
                (paid by the party escalating a resolved round - a separate bond
                from the juror bond above, never the same payment)
              </span>
              <table className="court-ladder-table">
                <thead>
                  <tr>
                    <th>Round</th>
                    <th>Bond to open (× b₀)</th>
                    <th>Cumulative (× b₀)</th>
                  </tr>
                </thead>
                <tbody>
                  {ladderReference.rounds.map((r) => (
                    <tr key={r.round}>
                      <td>{r.round}</td>
                      <td>{r.roundMultiple}×</td>
                      <td>{r.cumulativeMultiple}×</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ color: 'var(--np-muted)' }}>
                Multiples of the case challenge bond b₀: an escalation request
                carries a bond txid and witness hashes, never an amount. Protocol
                ceiling {ladderReference.rounds.length} rounds - a case may
                declare a lower cap, and this console does not guess one.
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="dispute-status-card">
        <div className="dispute-status-head">
          <strong>Open disputes</strong>
          <label
            className="text-[10px] uppercase tracking-widest"
            style={{ color: 'var(--np-muted)', fontFamily: 'var(--np-font-mono)', cursor: 'pointer' }}
            title="e2e and probe disputes are hidden during the testing phase"
          >
            <input type="checkbox" checked={showTests} onChange={toggleShowTests} style={{ marginRight: '0.35rem' }} />
            show test disputes
          </label>
        </div>
        {relayState === 'error' && (
          <div className="dispute-status-phase" data-testid="court-relay-error" role="status">
            Could not reach {relayUrl} - retrying. This is a fetch failure, not a
            statement that no dispute exists.
          </div>
        )}
        {visibleDisputes.length === 0 && relayState !== 'error' && (
          <div className="dispute-status-phase">
            {synced
              ? 'No live disputes on the relay.'
              : `Reading disputes from ${relayUrl}…`}
          </div>
        )}
        {hiddenTestCount > 0 && (
          <div className="dispute-status-phase" style={{ color: 'var(--np-muted)' }}>
            {hiddenTestCount} test dispute{hiddenTestCount === 1 ? '' : 's'} hidden during the testing phase.
          </div>
        )}
        {visibleDisputes.map((d) => {
          const transition = disputeTransitionCopy(d.original, d.proposed);
          const windowCopy = appealWindowCopy(d.deadline, now);
          return (
            <div key={d.eventId} className="dispute-status-phase" data-testid={`dispute-row-${d.eventId.slice(0, 8)}`}>
              <div><strong>{labelFor(d)}</strong></div>
              {(transition || windowCopy) && (
                <div style={{ color: 'var(--np-muted)' }}>
                  {transition}{transition && windowCopy ? ' · ' : ''}{windowCopy}
                </div>
              )}
              <LaneSummary
                lane={laneFor(d)}
                configured={escalationKind !== null}
                rosterSize={thresholds.get(d.eventId) ?? null}
              />
              <div style={{ marginTop: '0.3rem' }}>
                <button type="button" className="dispute-btn" disabled={!signEvent || !previewBond}
                  title={`Dispute ${d.eventId.slice(0, 12)}…`}
                  onClick={() => void joinCandidacy(d)}>
                  Join the jury - {(previewBond ?? 0).toLocaleString('en-US')} sats bond
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {myPubkey && (
        <div className="dispute-status-card">
          <div className="dispute-status-head"><strong>My candidacies</strong></div>
          {candidacies.size === 0 && (
            <div className="dispute-status-phase">
              {relayState === 'error'
                ? 'Could not read your candidacies from the relay - retrying.'
                : synced
                  ? 'None yet.'
                  : 'Reading your candidacies…'}
            </div>
          )}
          {[...candidacies.values()]
            .filter((c) => showTests || !isTestDispute(disputes.get(c.disputeId)?.escrowId))
            .sort((a, b) => b.createdAt - a.createdAt)
            .map((c) => {
              const d = disputes.get(c.disputeId);
              return (
                <div key={c.eventId} className="dispute-status-phase" data-testid={`candidacy-row-${c.eventId.slice(0, 8)}`}>
                  You are a candidate for <strong>{d ? labelFor(d) : 'a closed dispute'}</strong> · bond {c.bondAmountSats.toLocaleString('en-US')} sats
                  {' '}
                  <button type="button" className="dispute-btn dispute-btn-danger" disabled={!signEvent}
                    onClick={() => void retractCandidacy(c)}>Retract</button>
                </div>
              );
            })}
        </div>
      )}

      <div className="dispute-status-card">
        <div className="dispute-status-head"><strong>Juror voting</strong></div>
        {visibleDisputes.length === 0 && (
          <div className="dispute-status-phase">
            {relayState === 'error'
              ? 'Could not read disputes from the relay - retrying.'
              : synced
                ? 'No disputes to vote on.'
                : 'Reading disputes…'}
          </div>
        )}
        {visibleDisputes.map((d) => (
          <VoteSection
            key={d.eventId}
            dispute={d}
            label={labelFor(d)}
            events={voteEvents.get(d.eventId) ?? []}
            selected={voteDisputeId === d.eventId}
            onSelect={() => setVoteDisputeId(voteDisputeId === d.eventId ? null : d.eventId)}
            threshold={thresholds.get(d.eventId) ?? null}
            roster={selectionByIdx.get(d.eventId) ?? null}
            jurorIdx={
              myPubkey
                ? selectionByIdx.get(d.eventId)?.get(myPubkey.toLowerCase())
                  ?? selectionByIdx.get(d.escrowId)?.get(myPubkey.toLowerCase())
                  ?? null
                : null
            }
            myPubkey={myPubkey}
            signEvent={signEvent}
            relayUrl={relayUrl}
            onStatus={setStatus}
            onError={setError}
            loadCommit={loadCommit}
            saveCommit={saveCommit}
            voteOutcome={voteOutcome}
            setVoteOutcome={setVoteOutcome}
          />
        ))}
      </div>

      <div className="dispute-status-card">
        <div className="dispute-status-head"><strong>Court inbox</strong>
          {nip60Signer
            ? <button type="button" className="dispute-btn" onClick={() => void drainInbox()} data-testid="court-inbox-drain">Unwrap</button>
            : myPubkey
              ? <span title="Gift wraps are NIP-44 encrypted; this login method holds no NIP-44 keys">🔒 locked for this login method</span>
              : <span>Sign in to unwrap court messages</span>}
        </div>
        {!myPubkey ? (
          <div className="dispute-status-phase">Sign in to read court messages.</div>
        ) : !nip60Signer ? (
          <div className="dispute-status-phase">
            Encrypted court messages are locked for this login method - no
            NIP-44 key is available, so nothing was read (not "no messages").
          </div>
        ) : relayState === 'error' ? (
          <div className="dispute-status-phase" data-testid="court-inbox-relay-error" role="status">
            Could not reach {relayUrl} for the court inbox - retrying. This is a
            fetch failure, not a statement that no message exists.
          </div>
        ) : !synced ? (
          <div className="dispute-status-phase">Reading the court inbox…</div>
        ) : inbox.length === 0 ? (
          <div className="dispute-status-phase">No court summons or ceremony messages.</div>
        ) : null}
        {inbox.map((r) => (
          <div
            key={r.wrapId}
            className="dispute-status-phase"
            data-testid={`inbox-row-${r.wrapId.slice(0, 8)}`}
            title={`Sender timestamp ${new Date(r.senderCreatedAt * 1000).toLocaleString()}`}
          >
            Court message · observed {new Date(r.firstSeen * 1000).toLocaleString()} · via {r.relays.join(', ')}
            <button type="button" className="dispute-btn" onClick={() => ackWrap(r.wrapId)}>Ack</button>
          </div>
        ))}
      </div>

      <AuditAnchorCard
        anchor={anchor.view}
        relay={anchor.relay}
        network={network}
        isLoading={anchor.isLoading}
        isError={anchor.isError}
      />
      <AuditChainCard audit={audit} network={network} signers={auditSigners} />

      {status && <div className="dispute-status-phase" role="status">{status}</div>}
      {error && <div className="dispute-status-phase" style={{ color: 'var(--np-accent)' }} role="alert">{error}</div>}
    </div>
  );
}

/**
 * LaneSummary - the v0.18.1 escalation lane for one dispute.
 *
 * Read-only by design: this console verifies observed requests and shows the
 * ladder arithmetic; it never publishes an escalation (that needs a bonded UTXO
 * witness the fund surface does not produce). Policy the case has not declared
 * reads "not declared" - never "legacy", which would be a claim the event stream
 * has not made.
 */
function LaneSummary({ lane, configured, rosterSize }: {
  lane: CaseLaneView;
  configured: boolean;
  rosterSize: number | null;
}): React.ReactElement {
  const strictCopy = lane.strict === true
    ? 'strict (fresh per-round bond)'
    : lane.strict === false
      ? 'one bond funds the ladder'
      : 'not declared';
  const capCopy = lane.policy.maxLadderRounds === null
    ? 'not declared'
    : `${lane.policy.maxLadderRounds} rounds`;
  const quorumCopy = lane.policy.confirmQuorum === null
    ? 'not declared'
    : String(lane.policy.confirmQuorum);
  const supermajority = rosterSize !== null && rosterSize >= 3
    ? confirmSupermajority(rosterSize)
    : null;

  return (
    <div className="court-lane" data-testid="case-lane">
      <div className="court-lane-line">
        Ladder: {lane.latestRound > 0 ? `round ${lane.latestRound} opened` : 'no rounds opened'}
        {' · '}Strict: {strictCopy}
        {' · '}Cap: {capCopy}
        {' · '}Quorum: {quorumCopy}
        {supermajority !== null && (
          <span style={{ color: 'var(--np-muted)' }}>
            {' '}(roster {rosterSize}, supermajority {supermajority})
          </span>
        )}
      </div>

      {!configured && (
        <div className="court-lane-line court-lane-muted">
          Case policy is not declared for this build either - see the panel note above.
        </div>
      )}

      {configured && lane.escalations.length === 0 && lane.concessions.length === 0 && lane.refusedCount === 0 && (
        <div className="court-lane-line court-lane-muted">
          No escalation requests observed for this case.
        </div>
      )}

      {configured && lane.escalations.map((row) => (
        <div
          key={row.eventId}
          className="court-lane-row"
          data-testid={`escalation-row-${row.openedRound}`}
          title={[
            `request ${row.eventId}`,
            `challenger ${row.challengerPubkey}`,
            `request hash ${row.requestHash}`,
            `membership bond ${row.bondProofHash}`,
            row.roundBondProofHash ? `per-round bond ${row.roundBondProofHash}` : 'no per-round bond (legacy)',
          ].join(' · ')}
        >
          round {row.openedRound} opened by the challenger
          {' · '}{row.perRoundWitness === 'fresh' ? 'fresh per-round bond' : 'one bond funds the ladder'}
          {' · '}{new Date(row.signedAtSec * 1000).toLocaleString()}
        </div>
      ))}

      {configured && lane.concessions.map((row) => (
        <div
          key={row.eventId}
          className="court-lane-row"
          data-testid="concession-row"
          title={`request ${row.eventId} · challenger ${row.challengerPubkey}`}
        >
          round {row.resolvedRound}: the challenger conceded (no further round)
        </div>
      ))}

      {configured && lane.refusedCount > 0 && (
        <div
          className="court-lane-line court-lane-warn"
          data-testid="lane-refusals"
          title={lane.refusals.map((r) => `${r.eventId}: ${r.reason}`).join('\n')}
        >
          {lane.refusedCount} escalation event{lane.refusedCount === 1 ? '' : 's'} rejected
          {' '}(signature, binding, case, or bond-witness rule)
        </div>
      )}
    </div>
  );
}

/**
 * AuditAnchorCard - the RECEIPT the host actually publishes on the relay.
 *
 * The host keeps the authoritative kind-39009 chain in Postgres and publishes a
 * signed kind-31337 head anchor instead. A verified anchor proves "a pinned
 * auditor signed (chain, N, H) for this network at T" - it does NOT prove the
 * chain, its history, or any entry; the chain itself is verified separately
 * through the host's read-only audit-chain API below.
 */
function AuditAnchorCard({
  anchor,
  relay,
  network,
  isLoading,
  isError,
}: {
  anchor: CourtAuditAnchorView;
  relay: string;
  network: 'demo' | 'testnet';
  isLoading: boolean;
  isError: boolean;
}): React.ReactElement {
  const latest = anchor.latest;
  const state = !anchor.configured
    ? 'unconfigured'
    : anchor.verified
      ? 'ok'
      : anchor.observedCount > 0
        ? 'warn'
        : 'empty';
  const badge = !anchor.configured
    ? 'not pinned'
    : anchor.verified
      ? 'head anchored'
      : anchor.observedCount > 0
        ? 'not verified'
        : 'no anchor';
  const primaryRejection = anchor.rejections[0]?.reason ?? null;
  const anchoredTitle = latest
    ? [
      `chain ${latest.chainId}`,
      `head ${latest.headHash}`,
      `head timestamp ${new Date(latest.headTimestamp * 1000).toISOString()}`,
      `anchored ${new Date(latest.anchoredAt * 1000).toISOString()}`,
      `signer ${latest.signer}`,
      `event ${latest.eventId}`,
    ].join(' · ')
    : undefined;

  return (
    <div className="dispute-status-card" data-testid="court-audit-anchor">
      <div className="dispute-status-head">
        <strong>Court audit head anchor</strong>
        <span
          className="court-audit-badge"
          data-state={state}
          data-network={network}
          title={anchoredTitle}
        >{badge}</span>
      </div>

      {!anchor.configured ? (
        <div className="dispute-status-phase court-lane-muted" data-testid="anchor-not-pinned">
          No auditor key pinned for this network.
        </div>
      ) : isError ? (
        <div className="dispute-status-phase court-lane-muted" data-testid="anchor-error">
          Could not reach {relay} for the Court head anchor. This is a fetch
          failure - it is not a statement that no anchor exists.
        </div>
      ) : isLoading && anchor.observedCount === 0 ? (
        <div className="dispute-status-phase court-lane-muted">Reading the Court head anchor…</div>
      ) : anchor.verified && latest ? (
        <>
          <div className="dispute-status-phase" data-testid="anchor-verified">
            Head anchored · seq {latest.sequence}
          </div>
          <div className="dispute-status-phase court-lane-muted" data-testid="anchor-receipt-note">
            Receipt only - the host publishes the full chain through its read-only
            audit-chain API; the anchor proves the head.
          </div>
        </>
      ) : anchor.observedCount > 0 ? (
        <div className="dispute-status-phase" data-testid="anchor-unverified">
          {primaryRejection === 'signer'
            ? 'Anchor observed, signer not pinned.'
            : `Head anchor observed but not verified (${(primaryRejection ?? 'unknown').replace(/_/g, ' ')}).`}
          {' '}Nothing is claimed about the chain.
        </div>
      ) : (
        <div className="dispute-status-phase" data-testid="anchor-none">
          No {network} Court head anchors published on {relay}.
        </div>
      )}
    </div>
  );
}

/**
 * AuditChainCard - the relay's optional LOCAL copy of kind-39009 entries plus
 * the host read-only audit-chain API verifier.
 *
 * The host's authoritative chain lives in Postgres and is published through
 * `GET /v1/court/audit-chain`. Relays usually carry zero kind-39009 entries, so
 * this card reports any observed local copy honestly and offers an explicit
 * full-chain verification against the host API (genesis -> head).
 */
function AuditChainCard({
  audit,
  network,
  signers,
}: {
  audit: AuditChainView;
  network: BaoNetworkId;
  signers: readonly string[];
}): React.ReactElement {
  const badge = !audit.configured
    ? 'not configured'
    : audit.error !== null
      ? 'local copy failed'
      : audit.length > 0
        ? 'relay copy'
        : 'not on relay';
  return (
    <div className="dispute-status-card" data-testid="court-audit">
      <div className="dispute-status-head">
        <strong>Court audit full chain</strong>
        <span
          className="court-audit-badge"
          data-state={!audit.configured ? 'unconfigured' : audit.error !== null ? 'bad' : audit.length > 0 ? 'warn' : 'empty'}
          title={audit.configured
            ? `relay copy${audit.chainId ? ` · chain ${audit.chainId}` : ''}${audit.head ? ` · highest #${audit.head.sequence}` : ''}`
            : undefined}
        >{badge}</span>
      </div>
      {!audit.configured ? (
        <div className="dispute-status-phase court-lane-muted" data-testid="audit-not-configured">
          Audit chain: not configured for this build (no pinned auditor key).
          Nothing here is verified, and the absence of entries is not evidence.
        </div>
      ) : audit.error !== null ? (
        <div className="dispute-status-phase" data-testid="audit-status">
          Local copy FAILED verification ({audit.error})
          {audit.length > 0 ? ` · ${audit.length} ${audit.length === 1 ? 'entry' : 'entries'}` : ''}
          {' '}· the host's authoritative chain is available through the audit-chain API.
        </div>
      ) : audit.length === 0 ? (
        <div className="dispute-status-phase" data-testid="audit-status">
          No kind-39009 entries on this relay - the host publishes the chain via its
          read-only audit-chain API; verify it below.
        </div>
      ) : (
        <div className="dispute-status-phase" data-testid="audit-status">
          <div>
            {audit.length} {audit.length === 1 ? 'entry' : 'entries'} observed on this relay - a
            local copy, not the host's authoritative chain.
            {audit.head ? ` · highest #${audit.head.sequence}` : ''}
            {audit.chainCount > 1 ? ` · ${audit.chainCount} chains observed` : ''}
          </div>
          {audit.actions.map((row) => (
            <div
              key={row.eventId}
              className="court-audit-row"
              title={`${row.eventId} · chain ${row.chainId} · ${new Date(row.timestamp * 1000).toISOString()}`}
            >
              #{row.sequence} {row.action} · {row.subject}
            </div>
          ))}
        </div>
      )}
      {audit.configured && <HostAuditChainVerifier network={network} signers={signers} />}
    </div>
  );
}

/**
 * HostAuditChainVerifier - on-demand verification of the host's kind-39009
 * audit chain through the public /v1/court/audit-chain API.
 *
 * Walks every page from genesis to head and verifies hash linkage + pinned
 * signer; when the host publishes event bodies it also verifies every Nostr
 * signature. The button is explicit because the chain is ~34k entries on
 * testnet; a fetch/verification failure is reported as a failure, never as an
 * empty or verified chain.
 */
function HostAuditChainVerifier({
  network,
  signers,
}: {
  network: BaoNetworkId;
  signers: readonly string[];
}): React.ReactElement {
  const [status, setStatus] = React.useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [result, setResult] = React.useState<CourtAuditHostVerification | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<{ verified: number; headSequence: number | null }>({
    verified: 0,
    headSequence: null,
  });
  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => {
    abortRef.current?.abort();
  }, []);

  const verify = React.useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('running');
    setError(null);
    setResult(null);
    setProgress({ verified: 0, headSequence: null });
    try {
      const verified = await verifyCourtAuditChainFromHost({
        network,
        allowedSigners: signers,
        signal: controller.signal,
        onProgress: (verifiedCount, headSequence) => {
          if (!controller.signal.aborted) {
            setProgress({ verified: verifiedCount, headSequence });
          }
        },
      });
      if (controller.signal.aborted) return;
      setResult(verified);
      setStatus('done');
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
      setStatus('error');
    }
  }, [network, signers]);

  return (
    <div className="dispute-status-phase" data-testid="court-audit-host">
      {status === 'running' ? (
        <div data-testid="audit-host-progress">
          Verifying host chain… {progress.verified.toLocaleString()} entries verified
          {progress.headSequence !== null ? ` · head #${progress.headSequence}` : ''}
        </div>
      ) : status === 'done' && result ? (
        result.length === 0 ? (
          <div data-testid="audit-host-result">
            Host API reports an empty chain. An empty chain is a fact, not evidence of integrity.
          </div>
        ) : (
          <div data-testid="audit-host-result">
            <div>
              Host API chain verified · {result.length.toLocaleString()} entries · head #{result.head?.sequence ?? '?'}
            </div>
            <div className="court-audit-row" data-testid="audit-host-signatures">
              {result.signaturesVerified
                ? 'Hash links and every kind-39009 signature verified against the pinned signer.'
                : 'Hash links verified against the pinned signer; event bodies are not published, so signatures were not verified.'}
            </div>
            {result.latestActions.map((row) => (
              <div
                key={row.eventId}
                className="court-audit-row"
                title={`${row.eventId} · chain ${row.chainId} · ${new Date(row.timestamp * 1000).toISOString()}`}
              >
                #{row.sequence} {row.action} · {row.subject}
              </div>
            ))}
          </div>
        )
      ) : status === 'error' ? (
        <div data-testid="audit-host-error">
          Host API verification failed: {error}. This is a fetch/verification failure -
          it is not a statement that no chain exists.
        </div>
      ) : (
        <div data-testid="audit-host-idle">
          The host publishes the full chain through its read-only audit-chain API.
          Verify all entries from genesis to head.
        </div>
      )}
      <button
        type="button"
        className="dispute-btn"
        data-testid="court-audit-verify"
        onClick={() => void verify()}
        disabled={status === 'running'}
      >
        {status === 'running' ? 'Verifying…' : status === 'done' ? 'Verify again' : 'Verify full chain from host API'}
      </button>
    </div>
  );
}

/**
 * VoteSection - the S6 per-dispute voting flow (COURT-GUI-WIRING-DESIGN.md
 * §2 S6): evidence summary, outcome choice, commit (salt generated + stored
 * locally), reveal (after the commit phase ends), and the vendor tally.
 */
function VoteSection(props: {
  dispute: DisputeRow;
  /** Human label for the dispute ("<campaign> - milestone N"). */
  label: string;
  events: CourtEvent[];
  selected: boolean;
  onSelect: () => void;
  /** Reveals needed to finalize. Null until a signed selection is observed -
   *  a missing selection must not default to an invented quorum. */
  threshold: number | null;
  /** Signed selection roster (lowercase pubkey → idx); null before selection. */
  roster: ReadonlyMap<string, number> | null;
  /** Roster index from the signed selection event (authoritative). */
  jurorIdx: number | null;
  myPubkey: string | null;
  signEvent: NonNullable<CourtPanelProps['signEvent']> | null;
  relayUrl: string;
  onStatus: (s: string) => void;
  onError: (s: string) => void;
  loadCommit: (disputeId: string) => { salt: string; outcome: 'challenger' | 'respondent' | null } | null;
  saveCommit: (disputeId: string, commit: { salt: string; outcome: 'challenger' | 'respondent' }) => void;
  voteOutcome: 'challenger' | 'respondent';
  setVoteOutcome: (o: 'challenger' | 'respondent') => void;
}): React.ReactElement {
  const { dispute, label, events, selected, onSelect, threshold, roster, jurorIdx, myPubkey, signEvent, relayUrl, onStatus, onError, loadCommit, saveCommit, voteOutcome, setVoteOutcome } = props;
  const [busy, setBusy] = React.useState(false);
  const [now, setNow] = React.useState(() => nowSeconds());
  React.useEffect(() => {
    const iv = setInterval(() => setNow(nowSeconds()), 15_000);
    return () => clearInterval(iv);
  }, []);

  // The event's own `deadline` tag when present; the builder's 20h window is
  // only the fallback (older disputes without the tag).
  const deadline = dispute.deadline ?? dispute.createdAt + 20 * 3600;
  // Selection is authoritative; per-event commits are only a fallback for
  // rounds where the roster changed after selection.
  const myIdx = jurorIdx ?? (myPubkey ? myIdxFromEvents(events, myPubkey) : null);
  // A threshold of 0 means "not observed", so foldVotes never declares the
  // tally finalized on a quorum nobody published.
  const knownThreshold = threshold ?? 0;
  const view: VoteView = React.useMemo(
    () => foldVotes(dispute.eventId, events, { threshold: knownThreshold, deadlineSeconds: deadline, now, ...(roster ? { roster } : {}) }),
    [dispute.eventId, events, knownThreshold, deadline, now, roster],
  );
  const window = revealWindow(deadline, now);
  const myStored = loadCommit(dispute.eventId);
  const mySalt = myStored?.salt ?? null;
  const myRow = view.rows.find((r) => r.pubkey === myPubkey) ?? null;
  const hasMyCommit = Boolean(myRow?.commit);
  const hasMyReveal = Boolean(myRow?.reveal);

  const doCommit = async () => {
    if (!myPubkey || !signEvent || myIdx === null) { onError('commit needs a signer and a selection (juror idx)'); return; }
    if (window.open) { onError('commit phase is over - only reveal remains'); return; }
    setBusy(true);
    onError('');
    try {
      // Fresh 32-byte salt + the committed OUTCOME, stored BEFORE anything is
      // published - without the outcome a reload would reveal the default
      // selection and forfeit the bond (hash mismatch).
      const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      saveCommit(dispute.eventId, { salt, outcome: voteOutcome });
      const t = commitTemplate({ disputeId: dispute.eventId, jurorIdx: myIdx, outcome: voteOutcome, salt, publisherPubkey: myPubkey, nowSeconds: nowSeconds() });
      const signed = await signEvent(t);
      const ok = await sendToRelay(relayUrl, signed);
      onStatus(ok ? 'Vote committed - the salt is stored locally; reveal after the commit phase.' : 'Relay did not accept the commit in time - try again.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'commit failed');
    } finally {
      setBusy(false);
    }
  };

  const doReveal = async () => {
    if (!myPubkey || !signEvent || myIdx === null) { onError('reveal needs a signer and a selection (juror idx)'); return; }
    if (!mySalt) { onError('no stored salt for this dispute - the commit cannot be revealed (non-reveal forfeiture applies)'); return; }
    if (!window.open) { onError('reveal window not open yet - the commit phase is still running'); return; }
    setBusy(true);
    onError('');
    try {
      // Reveal the STORED outcome (legacy bare-salt records fall back to the
      // live select, with the mismatch risk called out by the UI).
      const revealOutcome = myStored?.outcome ?? voteOutcome;
      const t = revealTemplate({ disputeId: dispute.eventId, jurorIdx: myIdx, outcome: revealOutcome, salt: mySalt, publisherPubkey: myPubkey, nowSeconds: nowSeconds() });
      const signed = await signEvent(t);
      const ok = await sendToRelay(relayUrl, signed);
      onStatus(ok ? 'Reveal published - your outcome + salt are now public and must match your commit.' : 'Relay did not accept the reveal in time - try again.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'reveal failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dispute-status-phase" data-testid={`vote-section-${dispute.eventId.slice(0, 8)}`}>
      <button type="button" onClick={onSelect} className="dispute-btn" style={{ marginBottom: '0.3rem' }}>
        {selected ? '▾' : '▸'} vote on {label}
      </button>
      {selected && (
        <div style={{ paddingLeft: '0.75rem', borderLeft: '2px solid var(--np-rule, #d8d2c4)' }}>
          <div title={`filed by ${dispute.publisher}`}>opened by {myPubkey && dispute.publisher.toLowerCase() === myPubkey.toLowerCase() ? 'you' : 'the other party'} · {new Date(dispute.createdAt * 1000).toLocaleString()}</div>
          <div data-testid="vote-tally">
            Tally: <strong>{view.tally.outcome || '-'}</strong> · reveals {view.revealsSoFar}/{threshold ?? '?'}{view.finalized ? ' - FINALIZED' : ''}
            {threshold === null && (
              <span title="No signed jury-selection event has been observed for this dispute; the reveal threshold is unknown.">
                {' '}· threshold unknown (no jury selection observed)
              </span>
            )}
            {view.tally.invalidReveals.length > 0 && <span title="reveals whose hash disagrees with their commit"> · ⚠ {view.tally.invalidReveals.length} invalid</span>}
          </div>
          {view.rows.length > 0 && (
            <div style={{ margin: '0.3rem 0' }}>
              {view.rows.map((r) => (
                <div key={`${r.pubkey}:${r.jurorIdx}`} data-testid={`vote-row-${r.jurorIdx}`} title={`juror ${r.pubkey}`}>
                  juror #{r.jurorIdx}{myPubkey && r.pubkey === myPubkey.toLowerCase() ? ' (you)' : ''} - {r.commit ? 'committed' : 'NO COMMIT'}{r.reveal ? ` → revealed ${r.reveal.outcome}` : ''}{r.mismatch ? ' ⚠ MISMATCH' : ''}
                </div>
              ))}
            </div>
          )}
          <div style={{ marginTop: '0.3rem' }}>
            <label style={{ marginRight: '0.75rem' }}>
              Outcome{' '}
              <select value={myStored?.outcome ?? voteOutcome} onChange={(e) => setVoteOutcome(e.target.value as 'challenger' | 'respondent')} disabled={hasMyCommit}>
                <option value="challenger">challenger</option>
                <option value="respondent">respondent</option>
              </select>
            </label>
            {!hasMyCommit ? (
              <button type="button" className="dispute-btn" disabled={busy || !signEvent || myIdx === null} data-testid="vote-commit" onClick={() => void doCommit()}>
                Commit vote 🔒
              </button>
            ) : !hasMyReveal ? (
              <button type="button" className="dispute-btn" disabled={busy || !signEvent || !window.open || !mySalt} data-testid="vote-reveal" onClick={() => void doReveal()} title={!window.open ? 'Commit phase still running' : !mySalt ? 'No stored salt' : ''}>
                Reveal vote 🔓
              </button>
            ) : (
              <span>✓ voted ({myRow?.reveal?.outcome})</span>
            )}
            {mySalt && !hasMyReveal && <span title="kept in localStorage until reveal - losing it forfeits the bond"> · salt stored ✓</span>}
          </div>
        </div>
      )}
    </div>
  );
}

/** This juror's roster index from their own signed commit/reveal events. */
function myIdxFromEvents(events: CourtEvent[], pubkey: string): number | null {
  for (const e of events) {
    if (e.pubkey.toLowerCase() !== pubkey.toLowerCase()) continue;
    const idx = Number(e.tags.find((t) => t[0] === 'juror')?.[1]);
    if (Number.isInteger(idx) && idx >= 1) return idx;
  }
  return null;
}

/** Fire-and-forget EVENT send with a bounded wait (round-4 lesson). */
async function sendToRelay(relayUrl: string, signed: { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string }): Promise<boolean> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    const timer = setTimeout(() => { try { ws.close(); } catch { /* noop */ } resolve(false); }, 5_000);
    try { ws = new WebSocket(relayUrl); } catch { clearTimeout(timer); resolve(false); return; }
    ws.onopen = () => {
      try { ws.send(JSON.stringify(['EVENT', signed])); } catch { clearTimeout(timer); resolve(false); }
    };
    ws.onmessage = (m) => {
      try {
        const msg = JSON.parse(String(m.data)) as unknown[];
        if (msg[0] === 'OK' && msg[1] === signed.id) {
          clearTimeout(timer);
          resolve(Boolean(msg[2]));
          ws.close();
        }
      } catch { /* ignore */ }
    };
    ws.onerror = () => { clearTimeout(timer); resolve(false); };
  });
}

/** Re-exported for the tab badge (summons count) in App. */
export function courtBadgeCount(inboxCount: number): number {
  return inboxCount;
}

/** Keep the tree-shaker honest: finalizeEvent/hexToBytes are used by tests
 *  that build fixtures for this panel's flows. */
export const _internal = { finalizeEvent, bytesToHex, hexToBytes };
