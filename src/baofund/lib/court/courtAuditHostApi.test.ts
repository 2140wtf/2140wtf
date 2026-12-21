import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';

import {
  buildCourtAuditEventTemplate,
  verifyCourtAuditEvent,
} from '@/baofund/court-core/courtAudit';
import { deriveCourtAuditChainId } from './courtAuditAnchor';
import { verifyCourtAuditChainFromHost } from './courtAuditHostApi';

const SK = generateSecretKey();
const PUB = getPublicKey(SK);
const OTHER_PUB = getPublicKey(generateSecretKey());
const NETWORK = 'testnet' as const;
const CHAIN_ID = deriveCourtAuditChainId(NETWORK);

function makeChain(count: number, signer = SK) {
  let head: { chainId: string; sequence: number; hash: string; timestamp: number } | null = null;
  const out: Array<{
    event: ReturnType<typeof finalizeEvent>;
    record: ReturnType<typeof verifyCourtAuditEvent>;
  }> = [];
  for (let i = 1; i <= count; i++) {
    const template = buildCourtAuditEventTemplate(
      { action: `coordinator.action_${i}`, subject: `subject-${i}`, details: { i } },
      CHAIN_ID,
      head,
      1_799_000_000 + i,
    );
    const event = finalizeEvent(template, signer);
    const record = verifyCourtAuditEvent(event, {
      expectedChainId: CHAIN_ID,
      allowedSigners: new Set([getPublicKey(signer).toLowerCase()]),
    });
    out.push({ event, record });
    head = {
      chainId: record.chainId,
      sequence: record.sequence,
      hash: record.eventId,
      timestamp: record.timestamp,
    };
  }
  return out;
}

type Chain = ReturnType<typeof makeChain>;

function entries(chain: Chain, includeEvents: boolean) {
  return chain.map(({ event, record }) => ({
    sequence: record.sequence,
    eventId: record.eventId,
    hash: record.eventId,
    previousHash: record.previousHash,
    signerPubkey: record.signerPubkey,
    action: record.action,
    subject: record.subject,
    createdAt: new Date(record.timestamp * 1000).toISOString(),
    ...(includeEvents ? { event } : {}),
  }));
}

function mockHost(
  chain: Chain,
  opts: {
    includeEvents?: boolean;
    pageSize?: number;
    mutateEntry?: (entry: Record<string, unknown>, index: number) => Record<string, unknown>;
    mutateData?: (data: Record<string, unknown>) => Record<string, unknown>;
    status?: number;
    chainId?: string;
  } = {},
) {
  const all = entries(chain, opts.includeEvents === true);
  if (opts.mutateEntry) {
    for (let i = 0; i < all.length; i++) {
      all[i] = opts.mutateEntry(all[i], i) as (typeof all)[number];
    }
  }
  const pageSize = opts.pageSize ?? 1000;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (opts.status && opts.status !== 200) {
      return new Response('nope', { status: opts.status });
    }
    const url = new URL(String(input));
    const from = Number(url.searchParams.get('from') ?? '1');
    const start = from - 1;
    const page = all.slice(start, start + pageSize);
    const nextFrom = start + page.length < all.length ? start + page.length + 1 : null;
    const headEntry = all[all.length - 1];
    let data: Record<string, unknown> = {
      chainId: opts.chainId ?? CHAIN_ID,
      network: NETWORK,
      head: headEntry ? { sequence: headEntry.sequence, eventId: headEntry.eventId, hash: headEntry.hash } : null,
      entries: page,
      eventsIncluded: opts.includeEvents === true,
      pagination: { from, limit: 1000, returned: page.length, nextFrom },
    };
    if (opts.mutateData) data = opts.mutateData(data);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('verifyCourtAuditChainFromHost', () => {
  it('walks every page from genesis to head and verifies metadata-only hash linkage', async () => {
    const chain = makeChain(5);
    const fetchMock = mockHost(chain, { includeEvents: false, pageSize: 2 });

    const progress: Array<{ verified: number; head: number | null }> = [];
    const result = await verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
      onProgress: (verified, head) => progress.push({ verified, head }),
    });

    expect(result.length).toBe(5);
    expect(result.head).toEqual({ sequence: 5, eventId: chain[4].event.id });
    expect(result.eventsIncluded).toBe(false);
    expect(result.signaturesVerified).toBe(false);
    expect(result.pages).toBe(3);
    expect(result.latestActions.map((a) => a.action)).toEqual([
      'coordinator.action_1',
      'coordinator.action_2',
      'coordinator.action_3',
      'coordinator.action_4',
      'coordinator.action_5',
    ]);
    expect(progress[progress.length - 1]).toEqual({ verified: 5, head: 5 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(urls[0]).toBe('https://api.test/v1/court/audit-chain?network=testnet&from=1&limit=1000');
    expect(urls[1]).toContain('from=3');
    expect(urls[2]).toContain('from=5');
    expect(urls.every((u) => u.startsWith('https://api.test/v1/court/audit-chain'))).toBe(true);
  });

  it('verifies every Nostr signature and tag binding when event bodies are included', async () => {
    const chain = makeChain(3);
    mockHost(chain, { includeEvents: true });

    const result = await verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB.toUpperCase()],
      apiBase: 'https://api.test/v1',
    });

    expect(result.eventsIncluded).toBe(true);
    expect(result.signaturesVerified).toBe(true);
    expect(result.length).toBe(3);
  });

  it('rejects a tampered signed event even when metadata still claims the same hash', async () => {
    const chain = makeChain(2);
    mockHost(chain, {
      includeEvents: true,
      mutateEntry: (entry, index) => (
        index === 0
          ? {
            ...entry,
            event: { ...(entry.event as Record<string, unknown>), content: '{"tampered":true}' },
          }
          : entry
      ),
    });

    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/entry 1 event rejected/);
  });

  it('rejects a broken previousHash link', async () => {
    const chain = makeChain(2);
    mockHost(chain, {
      mutateEntry: (entry, index) => (
        index === 1 ? { ...entry, previousHash: 'ab'.repeat(32) } : entry
      ),
    });

    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/entry 2 previousHash/);
  });

  it('rejects an entry signed by an unpinned key', async () => {
    const otherChain = makeChain(1, generateSecretKey());
    mockHost(otherChain, {
      mutateEntry: (entry) => ({ ...entry, signerPubkey: OTHER_PUB }),
    });

    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/signer is not pinned/);
  });

  it('rejects a head that does not match the verified last entry', async () => {
    const chain = makeChain(2);
    mockHost(chain, {
      mutateData: (data) => ({
        ...data,
        head: { sequence: 3, eventId: chain[1].event.id, hash: chain[1].event.id },
      }),
    });

    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/head sequence/);
  });

  it('rejects a chain id for a different network', async () => {
    const chain = makeChain(1);
    mockHost(chain, { chainId: deriveCourtAuditChainId('demo') });

    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/chain id/);
  });

  it('reports an empty chain honestly without calling it verified integrity', async () => {
    mockHost([], { includeEvents: true });

    const result = await verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    });

    expect(result.length).toBe(0);
    expect(result.head).toBeNull();
    expect(result.signaturesVerified).toBe(false);
    expect(result.eventsIncluded).toBe(true);
  });

  it('refuses to run without a pinned signer and surfaces HTTP failures', async () => {
    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/no pinned auditor key/);

    mockHost(makeChain(1), { status: 500 });
    await expect(verifyCourtAuditChainFromHost({
      network: NETWORK,
      allowedSigners: [PUB],
      apiBase: 'https://api.test/v1',
    })).rejects.toThrow(/host API HTTP 500/);
  });
});
