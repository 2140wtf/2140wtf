import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { buildCourtAuditEventTemplate } from '@/baofund/court-core/courtAudit';
import {
  buildCourtEscalationRequest,
  courtEscalationRequestSignedContent,
} from '@/baofund/court-core/courtEscalationRequest';
import { resetFundNetwork, setFundNetwork } from '@/baofund/lib/fundNetworkStore';
import { deriveCourtAuditChainId, type CourtAuditAnchorView } from '@/baofund/lib/court/courtAuditAnchor';
import { CourtPanel } from './CourtPanel';

// The head anchor is fetched by a React Query hook. It is mocked here so the
// panel's four honest states are exercisable without a relay; the real hook has
// its own test (useCourtAuditAnchors.test.tsx).
const anchorState = vi.hoisted(() => ({
  view: null as unknown,
  networks: [] as string[],
}));

vi.mock('@/hooks/useCourtAuditAnchors', () => ({
  useCourtAuditAnchors: (network: 'demo' | 'testnet') => {
    anchorState.networks.push(network);
    return {
      view: anchorState.view ?? {
        configured: false,
        verified: false,
        latest: null,
        observedCount: 0,
        rejected: 0,
        rejections: [],
      },
      relay: network === 'testnet' ? 'wss://relay-testnet.bao.markets' : 'wss://relay.bao.markets',
      isLoading: false,
      isError: false,
    };
  },
}));

class Socket {
  static OPEN = 1;
  static sockets: Socket[] = [];
  readyState = 1;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;
  sent: unknown[][] = [];
  constructor() {
    Socket.sockets.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  receive(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  fail() { this.onerror?.(); }
  close() { this.readyState = 3; this.onclose?.(); }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Socket.sockets = [];
  vi.stubGlobal('WebSocket', Socket);
  try { window.localStorage.clear(); } catch { /* jsdom storage */ }
  anchorState.view = null;
  anchorState.networks = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetFundNetwork();
});

// Validly signed fixtures: the panel verifies signatures before folding.
const COURT_TEST_SK = generateSecretKey();
function disputeEvent(id: string, escrow: string) {
  return finalizeEvent(
    {
      kind: 38025,
      created_at: 1_700_000_000,
      content: '{}',
      tags: [
        ['d', id],
        ['market', escrow],
        ['challenger', getPublicKey(COURT_TEST_SK)],
        ['original', 'refund'],
        ['proposed', 'released'],
        ['deadline', '1700086400'],
      ],
    },
    COURT_TEST_SK,
  );
}

async function render(overrides: Partial<React.ComponentProps<typeof CourtPanel>> = {}) {
  await act(async () => root.render(
    <CourtPanel
      myPubkey={null}
      nip60Signer={null}
      signEvent={null}
      relayUrl="wss://relay.test"
      campaigns={[{ id: 'd1', frId: 'fr_real', title: 'Solar Microgrid' }]}
      {...overrides}
    />,
  ));
  const sock = Socket.sockets[0];
  if (!sock) throw new Error('court socket not opened');
  return sock;
}

it('shows human-readable disputes and hides test rows by default', async () => {
  const sock = await render();
  await act(async () => {
    sock.receive(['EVENT', 'court-s4', disputeEvent('a'.repeat(64), 'escrow:fr_real::m2')]);
    sock.receive(['EVENT', 'court-s4', disputeEvent('b'.repeat(64), 'escrow:fr_court_e2e_123::m1')]);
    sock.receive(['EOSE', 'court-s4']);
  });

  const text = container.textContent ?? '';
  // Names + words, not ids: campaign title, milestone, transition verbs.
  expect(text).toContain('Legacy flat-bond preview');
  expect(text).toContain('Solar Microgrid - milestone 2');
  expect(text).toContain('Refund requested - Release proposed');
  expect(text).toContain('Join the jury');
  // Raw protocol values never render as visible text.
  expect(text).not.toContain('court_e2e');
  expect(text).not.toContain('a'.repeat(64));
  expect(text).not.toContain('escrow:fr_real');
  // The e2e dispute is hidden with a counter.
  expect(text).toContain('1 test dispute hidden during the testing phase.');

  const toggle = container.querySelector('input[type=checkbox]') as HTMLInputElement;
  expect(toggle).toBeTruthy();
  await act(async () => toggle.click());
  const shown = container.textContent ?? '';
  expect(shown).toContain('Unknown campaign - milestone 1');
  expect(shown).not.toContain('test dispute hidden');
});

it('shows the empty state when the relay has no disputes', async () => {
  const sock = await render();
  await act(async () => sock.receive(['EOSE', 'court-s4']));
  expect(container.textContent).toContain('No live disputes on the relay.');
});

it('never presents a pending or failed read as "no disputes"', async () => {
  const sock = await render();
  // Before EOSE the query is still in flight; an empty list is not evidence.
  expect(container.textContent).toContain('Reading disputes from wss://relay.test');
  expect(container.textContent).not.toContain('No live disputes on the relay.');

  await act(async () => sock.fail());
  expect(container.textContent).toContain('This is a fetch failure, not a');
  expect(container.textContent).not.toContain('No live disputes on the relay.');
});

it('does not claim an empty court inbox when signed out', async () => {
  const sock = await render();
  await act(async () => sock.receive(['EOSE', 'court-s4']));
  const text = container.textContent ?? '';
  expect(text).toContain('Sign in to read court messages.');
  expect(text).not.toContain('No court summons or ceremony messages.');
});

it('shows an unknown vote threshold instead of inventing a quorum', async () => {
  const sock = await render();
  await act(async () => {
    sock.receive(['EVENT', 'court-s4', disputeEvent('a'.repeat(64), 'escrow:fr_real::m2')]);
    sock.receive(['EOSE', 'court-s4']);
  });
  const voteToggle = [...container.querySelectorAll('button')]
    .find((b) => (b.textContent ?? '').includes('vote on')) as HTMLButtonElement | undefined;
  expect(voteToggle).toBeTruthy();
  await act(async () => voteToggle!.click());

  const text = container.textContent ?? '';
  expect(text).toContain('reveals 0/?');
  expect(text).toContain('threshold unknown (no jury selection observed)');
  expect(text).not.toContain('reveals 0/2');
  expect(text).not.toContain('FINALIZED');
});

it('keeps a candidacy when the relay rejects the NIP-09 retraction', async () => {
  const sk = generateSecretKey();
  const me = getPublicKey(sk);
  const disputeId = 'a'.repeat(64);
  const candidacy = finalizeEvent(
    {
      kind: 39001,
      created_at: 1_700_000_000,
      content: JSON.stringify({ stakeCapacitySats: 10_000, wotScore: 50, categories: ['markets'] }),
      tags: [
        ['d', disputeId],
        ['dispute', disputeId],
        ['market', 'escrow:fr_real::m2'],
        ['bond', '10000'],
        ['address', 'pending'],
      ],
    },
    sk,
  );
  const sock = await render({
    myPubkey: me,
    signEvent: async (t) => finalizeEvent(t, sk) as never,
  });

  await act(async () => {
    sock.receive(['EVENT', 'court-s4', candidacy]);
    sock.receive(['EOSE', 'court-s4']);
  });
  const retract = container.querySelector('[data-testid^="candidacy-row-"] button') as HTMLButtonElement | null;
  expect(retract).toBeTruthy();

  await act(async () => {
    retract!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
  const publishSocket = Socket.sockets[1];
  expect(publishSocket).toBeTruthy();
  const signed = (publishSocket.sent[0] as [string, { id: string }])[1];
  await act(async () => {
    publishSocket.receive(['OK', signed.id, false, 'blocked: deletion rejected']);
  });

  const text = container.textContent ?? '';
  expect(text).toContain('did not accept the retraction');
  expect(container.querySelector('[data-testid^="candidacy-row-"]')).toBeTruthy();
});

/* -------------------------------------------------------------------------- */
/* v0.18.1 lane: config-gated, read-only                                       */
/* -------------------------------------------------------------------------- */

const ME_PUB = getPublicKey(COURT_TEST_SK);
const CHAIN = 'e'.repeat(64);

function showCandidacyCard() {
  window.localStorage.setItem('bao.court.explainer', '1');
}

function auditChain(count: number, chainId = CHAIN) {
  const events: Array<{ id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string }> = [];
  let head: { chainId: string; sequence: number; hash: string; timestamp: number } | null = null;
  for (let i = 1; i <= count; i += 1) {
    const timestamp = 1_700_000_000 + i;
    const template = buildCourtAuditEventTemplate(
      { action: `court-action-${i}`, subject: 'case-subject' },
      chainId,
      head,
      timestamp,
    );
    const signed = finalizeEvent(template, COURT_TEST_SK);
    events.push(signed as never);
    head = { chainId, sequence: i, hash: signed.id, timestamp };
  }
  return events;
}

function escalationFixture(caseId: string) {
  const draft = buildCourtEscalationRequest({
    caseId,
    round: 1,
    challengerPubkey: ME_PUB,
    bondTxid: '1'.repeat(64),
    bondProofHash: '2'.repeat(64),
    roundBondProofHash: '3'.repeat(64),
    eventId: '0'.repeat(64),
    signedAtSec: 1_700_000_100,
  });
  const content = courtEscalationRequestSignedContent(draft);
  return finalizeEvent(
    { kind: 39_020, created_at: draft.signedAtSec, tags: [], content },
    COURT_TEST_SK,
  );
}

it('renders the ladder bond table and never claims a lane it did not ask for', async () => {
  showCandidacyCard();
  const sock = await render();
  await act(async () => {
    sock.receive(['EVENT', 'court-s4', disputeEvent('a'.repeat(64), 'escrow:fr_real::m2')]);
    sock.receive(['EOSE', 'court-s4']);
  });
  const text = container.textContent ?? '';

  // The ladder schedule is the engine's, shown as multiples of b0.
  expect(text).toContain('Challenger ladder bond');
  expect(text).toContain('Bond to open (× b₀)');
  expect(text).toContain('4×');
  expect(text).toContain('364×');

  // Unconfigured lane/audit say so; policy is never asserted.
  expect(text).toContain('Escalation lane: not configured for this build');
  expect(text).toContain('Audit chain: not configured for this build');
  expect(text).toContain('Strict: not declared');
  expect(text).toContain('Cap: not declared');
  expect(text).toContain('Quorum: not declared');
  expect(text).not.toContain('No escalation requests observed');
  expect(text).not.toMatch(/0 escalations/);
  expect(container.querySelector('[data-testid="court-audit"]')).toBeTruthy();
  expect(container.querySelector('[data-testid="audit-not-configured"]')).toBeTruthy();
});

it('subscribes to the escalation and audit filters only when they are configured', async () => {
  vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', '39020');
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', ME_PUB);
  const sock = await render();

  const req = sock.sent[0];
  expect(req?.[0]).toBe('REQ');
  const filters = (req ?? []).slice(2) as Array<Record<string, unknown>>;
  expect(filters).toContainEqual({ kinds: [39_020], limit: 200 });
  expect(filters).toContainEqual({ kinds: [39_009], authors: [ME_PUB], limit: 500 });
});

it('does not subscribe to either lane filter without config', async () => {
  const sock = await render();
  const filters = (sock.sent[0] ?? []).slice(2) as Array<Record<string, unknown>>;
  const kinds = filters.flatMap((f) => (f.kinds as number[]) ?? []);
  expect(kinds).not.toContain(39_020);
  expect(kinds).not.toContain(39_009);
});

it('shows observed kind-39009 entries as an unpublished local copy, never as a verified chain', async () => {
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', ME_PUB);
  vi.stubEnv('VITE_FUND_COURT_AUDIT_CHAIN_ID', CHAIN);
  const sock = await render();

  await act(async () => {
    for (const event of auditChain(2)) sock.receive(['EVENT', 'court-s4', event]);
  });

  const text = container.textContent ?? '';
  expect(text).toContain('2 entries observed on this relay');
  expect(text).toContain('not the host');
  expect(text).toContain('highest #2');
  expect(text).toContain('court-action-2');
  // The host keeps the full chain in Postgres; a local copy is not that chain.
  expect(text).not.toContain('Signed audit chain verified');
  const badge = container.querySelector('[data-testid="court-audit"] .court-audit-badge');
  expect(badge?.textContent).toBe('relay copy');
  expect(badge?.getAttribute('data-state')).toBe('warn');
});

it('reports a local copy signed by an unpinned key as failed, not verified', async () => {
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', 'c'.repeat(64));
  const sock = await render();

  await act(async () => {
    for (const event of auditChain(2)) sock.receive(['EVENT', 'court-s4', event]);
  });

  const text = container.textContent ?? '';
  expect(text).toContain('Local copy FAILED verification (signer_not_allowed)');
  expect(text).not.toContain('Signed audit chain verified');
  const badge = container.querySelector('[data-testid="court-audit"] .court-audit-badge');
  expect(badge?.getAttribute('data-state')).toBe('bad');
});

/* -------------------------------------------------------------------------- */
/* Court audit HEAD ANCHOR (kind 31337) - receipt only                         */
/* -------------------------------------------------------------------------- */

const ANCHOR_NOW = 1_799_000_000;
const ANCHOR_HEAD = 'ab'.repeat(32);

function anchorView(overrides: Partial<CourtAuditAnchorView> = {}): CourtAuditAnchorView {
  return {
    configured: true,
    verified: true,
    latest: {
      eventId: 'd'.repeat(64),
      signer: ME_PUB,
      chainId: '1229580ed2eaa1f4f1a6132dad549d4e33be763048860b73e2ad4fc85f485c15',
      network: 'testnet',
      sequence: 81,
      headHash: ANCHOR_HEAD,
      headTimestamp: ANCHOR_NOW,
      anchoredAt: ANCHOR_NOW + 30,
    },
    observedCount: 1,
    rejected: 0,
    rejections: [],
    ...overrides,
  };
}

it('renders a verified head anchor as a receipt, never as chain verification', async () => {
  anchorState.view = anchorView();
  await render();
  const text = container.textContent ?? '';

  expect(text).toContain('Head anchored · seq 81');
  expect(text).toContain('Receipt only');
  expect(text).toContain('the host publishes the full chain through its read-only');
  expect(text).not.toContain('chain verified');
  expect(text).not.toContain('Chain verified');

  const badge = container.querySelector('[data-testid="court-audit-anchor"] .court-audit-badge');
  expect(badge?.getAttribute('data-state')).toBe('ok');
  // Ids (chain/head/signer/event) live in the title only.
  const title = badge?.getAttribute('title') ?? '';
  expect(title).toContain(ANCHOR_HEAD);
  expect(title).toContain('1229580ed2eaa1f4f1a6132dad549d4e33be763048860b73e2ad4fc85f485c15');
  expect(text).not.toContain(ANCHOR_HEAD);
});

it('marks an observed anchor from an unpinned signer as amber, not verified', async () => {
  anchorState.view = anchorView({
    verified: false,
    latest: null,
    observedCount: 1,
    rejected: 1,
    rejections: [{ reason: 'signer', count: 1 }],
  });
  await render();
  const text = container.textContent ?? '';

  expect(text).toContain('Anchor observed, signer not pinned.');
  const badge = container.querySelector('[data-testid="court-audit-anchor"] .court-audit-badge');
  expect(badge?.getAttribute('data-state')).toBe('warn');
});

it('says no testnet anchors were published when the relay has none', async () => {
  anchorState.view = anchorView({
    verified: false,
    latest: null,
    observedCount: 0,
    rejected: 0,
  });
  await render();
  const text = container.textContent ?? '';

  expect(text).toContain('No testnet Court head anchors published on wss://relay-testnet.bao.markets.');
  const badge = container.querySelector('[data-testid="court-audit-anchor"] .court-audit-badge');
  expect(badge?.getAttribute('data-state')).toBe('empty');
});

it('says no demo anchors were published on the demo relay, not "not configured"', async () => {
  setFundNetwork('demo');
  anchorState.view = anchorView({
    verified: false,
    latest: null,
    observedCount: 0,
    rejected: 0,
  });
  await render();
  const text = container.textContent ?? '';

  expect(anchorState.networks).toContain('demo');
  expect(text).toContain('No demo Court head anchors published on wss://relay.bao.markets.');
  expect(text).not.toContain('No auditor key pinned for this network');
});

it('says no auditor key is pinned when this build has no anchor pin', async () => {
  await render();
  const text = container.textContent ?? '';

  expect(text).toContain('No auditor key pinned for this network.');
  const badge = container.querySelector('[data-testid="court-audit-anchor"] .court-audit-badge');
  expect(badge?.getAttribute('data-state')).toBe('unconfigured');
});

it('points the audit-full-chain card at the host API verifier instead of "not published"', async () => {
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', ME_PUB);
  await render();
  const text = container.textContent ?? '';
  expect(text).toContain('Court audit full chain');
  expect(text).toContain('No kind-39009 entries on this relay');
  expect(text).toContain('publishes the chain via its');
  expect(text).toContain('read-only audit-chain API');
  expect(text).toContain('Verify full chain from host API');
  expect(text).not.toContain('Signed audit chain verified');
  const badge = container.querySelector('[data-testid="court-audit"] .court-audit-badge');
  expect(badge?.textContent).toBe('not on relay');
  expect(container.querySelector('[data-testid="court-audit-verify"]')).toBeTruthy();
});

it('verifies the full chain through the host API when the button is clicked', async () => {
  setFundNetwork('testnet');
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', ME_PUB);
  const chainId = deriveCourtAuditChainId('testnet');
  const events = auditChain(2, chainId);
  const entries = events.map((event) => ({
    sequence: Number(event.tags.find((t) => t[0] === 'seq')?.[1]),
    eventId: event.id,
    hash: event.id,
    previousHash: event.tags.find((t) => t[0] === 'prev')?.[1],
    signerPubkey: event.pubkey,
    action: event.tags.find((t) => t[0] === 'action')?.[1],
    subject: event.tags.find((t) => t[0] === 'subject')?.[1],
    createdAt: new Date(event.created_at * 1000).toISOString(),
  }));
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
    data: {
      chainId,
      network: 'testnet',
      head: { sequence: 2, eventId: events[1].id, hash: events[1].id },
      entries,
      eventsIncluded: false,
      pagination: { from: 1, limit: 1000, returned: 2, nextFrom: null },
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  await render();

  const button = container.querySelector('[data-testid="court-audit-verify"]') as HTMLButtonElement;
  expect(button).toBeTruthy();
  await act(async () => {
    button.click();
    await new Promise((r) => setTimeout(r, 10));
  });

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/court/audit-chain?network=testnet&from=1&limit=1000');
  const text = container.textContent ?? '';
  expect(text).toContain('Host API chain verified · 2 entries · head #2');
  expect(text).toContain('signatures were not verified');
});

it('renders a verified escalation row with ids kept in the title', async () => {
  vi.stubEnv('VITE_FUND_COURT_ESCALATION_KIND', '39020');
  const sock = await render();
  const dispute = disputeEvent('a'.repeat(64), 'escrow:fr_real::m2');
  const event = escalationFixture(dispute.id);

  await act(async () => {
    sock.receive(['EVENT', 'court-s4', dispute]);
    sock.receive(['EVENT', 'court-s4', event]);
  });

  const text = container.textContent ?? '';
  expect(text).toContain('round 2 opened by the challenger');
  expect(text).toContain('fresh per-round bond');
  // Raw 64-hex ids never render as visible text (owner rule).
  expect(text).not.toContain(event.id);
  const row = container.querySelector('[data-testid="escalation-row-2"]');
  expect(row).toBeTruthy();
  expect(row?.getAttribute('title')).toContain(event.id);
});

it('excludes a dispute filed by a third party on another challenger\'s behalf', async () => {
  const sock = await render();
  const attacker = generateSecretKey();
  const forged = finalizeEvent(
    {
      kind: 38025,
      created_at: 1_700_000_000,
      content: '{}',
      tags: [
        ['market', 'escrow:fr_real::m2'],
        // Claims the real signer as challenger while signed by an attacker.
        ['challenger', getPublicKey(COURT_TEST_SK)],
        ['original', 'refund'],
        ['proposed', 'released'],
        ['deadline', '1700086400'],
      ],
    },
    attacker,
  );

  await act(async () => {
    sock.receive(['EVENT', 'court-s4', forged]);
    sock.receive(['EOSE', 'court-s4']);
  });

  expect(container.querySelector('[data-testid^="dispute-row-"]')).toBeNull();
  expect(container.textContent).toContain('No live disputes on the relay.');
});

it('shows when this client observed an inbox wrap, not the sender clock', async () => {
  const sk = generateSecretKey();
  const me = getPublicKey(sk);
  // NIP-59 intentionally fuzzes the sender timestamp; a 1970 created_at must
  // not be presented as the message time.
  const wrap = finalizeEvent(
    { kind: 1059, created_at: 1, content: '', tags: [['p', me]] },
    sk,
  );
  const sock = await render({ myPubkey: me });

  await act(async () => {
    sock.receive(['EVENT', 'court-s4', wrap]);
    sock.receive(['EOSE', 'court-s4']);
  });

  const row = container.querySelector('[data-testid^="inbox-row-"]') as HTMLElement | null;
  expect(row).toBeTruthy();
  const text = row?.textContent ?? '';
  expect(text).toContain('observed');
  expect(text).not.toContain(new Date(1 * 1000).toLocaleString());
  expect(text).toContain(String(new Date().getFullYear()));
  expect(row?.getAttribute('title')).toContain(new Date(1 * 1000).toLocaleString());
});
