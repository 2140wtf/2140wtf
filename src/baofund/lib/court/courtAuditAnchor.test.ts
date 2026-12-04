/**
 * Court audit HEAD ANCHOR fold tests.
 *
 * Fixtures are REAL signed kind-31337 events, built the way the host publishes
 * them (tags + canonical JSON content), so the tag gates, the content
 * consistency checks, the NIP-01 signature gate and the signer pin are all
 * exercised end to end. No relay, no network.
 *
 * The chain ids are pinned to the values derived today for each network
 * (testnet `1229580e...5c15` is the live anchor's `chain` tag, verified
 * 2026-12-04); a change to the derivation must fail this file.
 */
import { describe, expect, it } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import {
  COURT_AUDIT_ANCHOR_KIND,
  COURT_AUDIT_ANCHOR_LABEL,
  COURT_AUDIT_CHAIN_DOMAIN,
  deriveCourtAuditChainId,
  foldAuditAnchors,
  type CourtAuditNetwork,
} from './courtAuditAnchor';
import type { CourtEvent } from './jurorCandidacy';

const SK = generateSecretKey();
const PUB = getPublicKey(SK);
const OTHER_SK = generateSecretKey();

const TESTNET_CHAIN = '1229580ed2eaa1f4f1a6132dad549d4e33be763048860b73e2ad4fc85f485c15';
const DEMO_CHAIN = 'b33080566eab4022f24dbc81cf64857bf832040da2085b303acd69a30885966a';

interface AnchorOverrides {
  network?: CourtAuditNetwork;
  sequence?: number;
  headHash?: string;
  headTimestamp?: number;
  anchoredAt?: number;
  label?: string;
  chainTag?: string;
  contentChainId?: string;
  contentNetwork?: string;
  version?: unknown;
  sk?: Uint8Array;
  createdAt?: number;
  contentOverride?: Record<string, unknown> | null;
  /** Extra tags appended after the three required ones (e.g. seq/head/head_ts). */
  extraTags?: string[][];
  kind?: number;
}

/** Build + sign one head anchor exactly as the host publishes it. */
function anchor(overrides: AnchorOverrides = {}): CourtEvent {
  const network = overrides.network ?? 'testnet';
  const chainId = deriveCourtAuditChainId(network);
  const headTimestamp = overrides.headTimestamp ?? 1_799_000_000;
  const anchoredAt = overrides.anchoredAt ?? headTimestamp + 30;
  const content = overrides.contentOverride === undefined
    ? JSON.stringify({
      v: overrides.version ?? 1,
      chainId: overrides.contentChainId ?? chainId,
      network: overrides.contentNetwork ?? network,
      sequence: overrides.sequence ?? 81,
      headHash: overrides.headHash ?? 'ab'.repeat(32),
      headTimestamp,
      anchoredAt,
    })
    : JSON.stringify(overrides.contentOverride);
  const signed = finalizeEvent(
    {
      kind: overrides.kind ?? COURT_AUDIT_ANCHOR_KIND,
      created_at: overrides.createdAt ?? anchoredAt,
      tags: [
        ['l', overrides.label ?? COURT_AUDIT_ANCHOR_LABEL],
        ['n', network],
        ['chain', overrides.chainTag ?? chainId],
        ...(overrides.extraTags ?? []),
      ],
      content,
    },
    overrides.sk ?? SK,
  );
  return signed as unknown as CourtEvent;
}

function fold(events: CourtEvent[], signers: readonly string[] = [PUB], network: CourtAuditNetwork = 'testnet') {
  return foldAuditAnchors(events, { network, allowedSigners: signers });
}

describe('deriveCourtAuditChainId', () => {
  it('derives the published testnet and demo chain ids', () => {
    expect(deriveCourtAuditChainId('testnet')).toBe(TESTNET_CHAIN);
    expect(deriveCourtAuditChainId('demo')).toBe(DEMO_CHAIN);
  });

  it('hashes the domain and network with a NUL separator', () => {
    // A different separator/domain must produce a different id (no collision by
    // concatenation: "v1testnet" would otherwise be reachable).
    expect(COURT_AUDIT_CHAIN_DOMAIN).toBe('BAO-Court/AuditChain/v1');
    expect(deriveCourtAuditChainId('testnet')).not.toBe(deriveCourtAuditChainId('demo'));
  });
});

describe('foldAuditAnchors - verified receipt', () => {
  it('accepts a well-formed anchor from a pinned signer', () => {
    const view = fold([anchor()]);
    expect(view.configured).toBe(true);
    expect(view.verified).toBe(true);
    expect(view.observedCount).toBe(1);
    expect(view.rejected).toBe(0);
    expect(view.latest).toMatchObject({
      chainId: TESTNET_CHAIN,
      network: 'testnet',
      sequence: 81,
      headHash: 'ab'.repeat(32),
      signer: PUB,
    });
  });

  it('never claims more than a receipt: the view carries no chain entries', () => {
    const view = fold([anchor()]);
    // The shape itself is the guardrail - there is nowhere to put a "chain".
    expect(Object.keys(view).sort()).toEqual(
      ['configured', 'latest', 'observedCount', 'rejected', 'rejections', 'verified'],
    );
  });

  it('accepts the version as the string "1" (same claim, not a boundary)', () => {
    const view = fold([anchor({ version: '1' })]);
    expect(view.verified).toBe(true);
  });

  it('selects the highest sequence regardless of delivery order', () => {
    const low = anchor({ sequence: 40 });
    const high = anchor({ sequence: 81, anchoredAt: 1_799_000_500 });
    expect(fold([low, high]).latest?.sequence).toBe(81);
    expect(fold([high, low]).latest?.sequence).toBe(81);
  });

  it('accepts the live schema’s mirrored seq/head/head_ts tags and ignores extras', () => {
    const view = fold([anchor({
      extraTags: [
        ['d', '1229580ed2eaa1f4:81:abababababababab'],
        ['seq', '81'],
        ['head', 'ab'.repeat(32)],
        ['head_ts', '1799000000'],
        ['alt', 'BAO Court audit chain head anchor'],
      ],
    })]);
    expect(view.verified).toBe(true);
  });

  it('refuses a seq tag that disagrees with the signed content', () => {
    const view = fold([anchor({ extraTags: [['seq', '80']] })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses a duplicated mirrored tag', () => {
    const view = fold([anchor({ extraTags: [['seq', '81'], ['seq', '81']] })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses a head tag that disagrees with the signed content', () => {
    const view = fold([anchor({ extraTags: [['head', 'cd'.repeat(32)]] })]);
    expect(view.verified).toBe(false);
  });

  it('breaks a sequence tie on the newest anchoredAt', () => {
    const older = anchor({ sequence: 81, anchoredAt: 1_799_000_400 });
    const newer = anchor({ sequence: 81, anchoredAt: 1_799_000_900 });
    expect(fold([older, newer]).latest?.anchoredAt).toBe(1_799_000_900);
    expect(fold([newer, older]).latest?.anchoredAt).toBe(1_799_000_900);
  });
});

describe('foldAuditAnchors - refusals', () => {
  it('refuses an anchor for another label (the market audit stream)', () => {
    const view = fold([anchor({ label: 'bao-audit-head-anchor' })]);
    expect(view.verified).toBe(false);
    expect(view.latest).toBeNull();
    expect(view.observedCount).toBe(0);
    expect(view.rejections).toContainEqual({ reason: 'label', count: 1 });
  });

  it('refuses content that is not a JSON object', () => {
    const view = fold([anchor({ contentOverride: null })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses a demo anchor read as testnet', () => {
    const view = fold([anchor({ network: 'demo' })], [PUB], 'testnet');
    expect(view.verified).toBe(false);
    expect(view.observedCount).toBe(1);
    expect(view.rejections).toContainEqual({ reason: 'network', count: 1 });
  });

  it('refuses a chain tag that is not the derived chain id', () => {
    const view = fold([anchor({ chainTag: 'f'.repeat(64) })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'chain', count: 1 });
  });

  it('refuses content that disagrees with the chain tag', () => {
    const view = fold([anchor({ contentChainId: 'f'.repeat(64) })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses content that disagrees with the network tag', () => {
    const view = fold([anchor({ contentNetwork: 'demo' })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses an unsupported content version', () => {
    expect(fold([anchor({ version: 2 })]).verified).toBe(false);
  });

  it('refuses a non-positive, fractional or unsafe sequence', () => {
    for (const sequence of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 2]) {
      const view = fold([anchor({ sequence })]);
      expect(view.verified, String(sequence)).toBe(false);
      expect(view.rejections, String(sequence)).toContainEqual({ reason: 'content', count: 1 });
    }
  });

  it('refuses a head hash that is not 32-byte hex', () => {
    for (const headHash of ['ab', 'AB'.repeat(32), 'zz'.repeat(32), '']) {
      expect(fold([anchor({ headHash })]).verified, headHash).toBe(false);
    }
  });

  it('refuses an anchor that predates the head it anchors', () => {
    const view = fold([anchor({ headTimestamp: 1_799_000_900, anchoredAt: 1_799_000_100 })]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses a tampered signature', () => {
    const event = anchor();
    const forged = { ...event, sig: '0'.repeat(128) };
    const view = fold([forged]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'signature', count: 1 });
  });

  it('refuses an anchor signed by a key outside the pin', () => {
    const view = fold([anchor({ sk: OTHER_SK })], [PUB]);
    expect(view.configured).toBe(true);
    expect(view.verified).toBe(false);
    expect(view.observedCount).toBe(1);
    expect(view.rejections).toContainEqual({ reason: 'signer', count: 1 });
  });

  it('refuses malformed JSON content', () => {
    const signed = finalizeEvent(
      {
        kind: COURT_AUDIT_ANCHOR_KIND,
        created_at: 1_799_000_100,
        tags: [['l', COURT_AUDIT_ANCHOR_LABEL], ['n', 'testnet'], ['chain', TESTNET_CHAIN]],
        content: '{not json',
      },
      SK,
    );
    const view = fold([signed as unknown as CourtEvent]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'content', count: 1 });
  });

  it('refuses oversized content before parsing it', () => {
    const signed = finalizeEvent(
      {
        kind: COURT_AUDIT_ANCHOR_KIND,
        created_at: 1_799_000_100,
        tags: [['l', COURT_AUDIT_ANCHOR_LABEL], ['n', 'testnet'], ['chain', TESTNET_CHAIN]],
        content: 'x'.repeat(5_000),
      },
      SK,
    );
    const view = fold([signed as unknown as CourtEvent]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'oversized', count: 1 });
  });

  it('refuses a duplicate tag (an anchor states each fact once)', () => {
    const signed = finalizeEvent(
      {
        kind: COURT_AUDIT_ANCHOR_KIND,
        created_at: 1_799_000_100,
        tags: [
          ['l', COURT_AUDIT_ANCHOR_LABEL],
          ['l', COURT_AUDIT_ANCHOR_LABEL],
          ['n', 'testnet'],
          ['chain', TESTNET_CHAIN],
        ],
        content: '{}',
      },
      SK,
    );
    const view = fold([signed as unknown as CourtEvent]);
    expect(view.verified).toBe(false);
    expect(view.rejections).toContainEqual({ reason: 'label', count: 1 });
  });
});

describe('foldAuditAnchors - configuration', () => {
  it('is unconfigured (and unverified) with no pinned signer', () => {
    const view = fold([anchor()], []);
    expect(view.configured).toBe(false);
    expect(view.verified).toBe(false);
    expect(view.latest).toBeNull();
    // The anchor was still OBSERVED - the UI must not say "none published".
    expect(view.observedCount).toBe(1);
    expect(view.rejected).toBe(1);
  });

  it('drops malformed pin entries instead of widening the set', () => {
    const view = foldAuditAnchors([anchor()], {
      network: 'testnet',
      allowedSigners: ['', 'not-a-key', ` ${PUB.toUpperCase()} `],
    });
    expect(view.configured).toBe(true);
    expect(view.verified).toBe(true);
  });

  it('ignores unrelated kinds entirely', () => {
    const view = fold([anchor({ kind: 31_338 })]);
    expect(view.observedCount).toBe(0);
    expect(view.verified).toBe(false);
  });

  it('caps the number of folded anchors, keeping the newest', () => {
    // 15 anchors, created_at ascending with sequence: only the newest 10 (seq
    // 6..15) are considered, so a stale over-delivery cannot hide the head.
    const many = Array.from({ length: 15 }, (_, i) => anchor({
      sequence: i + 1,
      headTimestamp: 1_799_000_000 + i,
      anchoredAt: 1_799_000_100 + i,
      createdAt: 1_799_000_100 + i,
    }));
    expect(fold(many).latest?.sequence).toBe(15);
  });
});
