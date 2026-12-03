import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { buildCourtAuditEventTemplate } from '@/baofund/court-core/courtAudit';
import {
  buildCourtEscalationRequest,
  courtEscalationRequestSignedContent,
} from '@/baofund/court-core/courtEscalationRequest';
import { CourtPanel } from './CourtPanel';

class Socket {
  static OPEN = 1;
  static sockets: Socket[] = [];
  readyState = 1;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  sent: unknown[][] = [];
  constructor() {
    Socket.sockets.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  receive(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Socket.sockets = [];
  vi.stubGlobal('WebSocket', Socket);
  try { window.localStorage.clear(); } catch { /* jsdom storage */ }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
        ['original', 'refund'],
        ['proposed', 'released'],
        ['deadline', '1700086400'],
      ],
    },
    COURT_TEST_SK,
  );
}

async function render() {
  await act(async () => root.render(
    <CourtPanel
      myPubkey={null}
      nip60Signer={null}
      signEvent={null}
      relayUrl="wss://relay.test"
      campaigns={[{ id: 'd1', frId: 'fr_real', title: 'Solar Microgrid' }]}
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

it('shows a verified audit chain only when the pinned signer verifies it', async () => {
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', ME_PUB);
  vi.stubEnv('VITE_FUND_COURT_AUDIT_CHAIN_ID', CHAIN);
  const sock = await render();

  await act(async () => {
    for (const event of auditChain(2)) sock.receive(['EVENT', 'court-s4', event]);
  });

  const text = container.textContent ?? '';
  expect(text).toContain('Signed audit chain verified');
  expect(text).toContain('2 entries');
  expect(text).toContain('head #2');
  expect(text).toContain('court-action-2');
  expect(container.querySelector('.court-audit-badge')?.getAttribute('data-state')).toBe('ok');
});

it('reports a chain signed by an unpinned key as NOT verified', async () => {
  vi.stubEnv('VITE_FUND_COURT_AUDIT_PUBKEYS', 'c'.repeat(64));
  const sock = await render();

  await act(async () => {
    for (const event of auditChain(2)) sock.receive(['EVENT', 'court-s4', event]);
  });

  const text = container.textContent ?? '';
  expect(text).toContain('Audit chain FAILED verification (signer_not_allowed)');
  expect(text).not.toContain('Signed audit chain verified');
  expect(container.querySelector('.court-audit-badge')?.getAttribute('data-state')).toBe('bad');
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
