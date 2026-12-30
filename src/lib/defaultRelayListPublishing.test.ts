import type { NostrEvent } from '@nostrify/nostrify';
import type { NostrSigner } from '@nostrify/types';
import { describe, expect, it, vi } from 'vitest';

import { APP_INDEXER_RELAYS, APP_RELAYS } from './appRelays';
import { publishDefaultRelayListsWithSigner } from './defaultRelayListPublishing';

function makeSigner(failKind?: number) {
  return {
    signEvent: vi.fn(async (template: { kind: number; content: string; tags: string[][]; created_at: number }): Promise<NostrEvent> => {
      if (template.kind === failKind) throw new Error('sign failed');
      return {
        id: String(template.kind).padStart(64, 'e'),
        pubkey: 'a'.repeat(64),
        kind: template.kind,
        created_at: template.created_at,
        content: template.content,
        tags: template.tags,
        sig: 'f'.repeat(128),
      };
    }),
  } as unknown as NostrSigner;
}

function makeNostr(failKind?: number) {
  const calls: Array<{ relays: string[]; event: NostrEvent }> = [];
  const nostr = {
    group: (relays: string[]) => ({
      event: async (event: NostrEvent) => {
        calls.push({ relays, event });
        if (event.kind === failKind) throw new Error('relay publish failed');
      },
    }),
  };
  return { nostr, calls };
}

describe('publishDefaultRelayListsWithSigner', () => {
  it('signs and publishes kind 10002 and 10050 to write relays + indexers', async () => {
    const signer = makeSigner();
    const { nostr, calls } = makeNostr();

    const result = await publishDefaultRelayListsWithSigner({ nostr, signer, clientName: '2140.wtf' });

    expect(result.relayListEvent?.kind).toBe(10002);
    expect(result.dmListEvent?.kind).toBe(10050);
    expect(result.relayListError).toBeUndefined();
    expect(result.dmListError).toBeUndefined();
    expect(calls).toHaveLength(2);

    const expectedRelays = [...APP_RELAYS.relays.map((r) => r.url), ...APP_INDEXER_RELAYS];
    for (const call of calls) expect(call.relays).toEqual(expectedRelays);

    const nip65 = calls.find((c) => c.event.kind === 10002)!.event;
    const dm = calls.find((c) => c.event.kind === 10050)!.event;
    expect(nip65.tags).toEqual([
      ['r', 'wss://relay.primal.net/'],
      ['r', 'wss://nos.lol/'],
      ['r', 'wss://relay.dreamith.to/'],
      ['client', '2140.wtf'],
      ['published_at', String(nip65.created_at)],
    ]);
    expect(dm.tags).toEqual([
      ['relay', 'wss://relay.dreamith.to/'],
      ['relay', 'wss://relay.primal.net/'],
      ['relay', 'wss://nos.lol/'],
      ['client', '2140.wtf'],
      ['published_at', String(dm.created_at)],
    ]);
  });

  it('returns a partial result when the kind-10050 publish fails', async () => {
    const signer = makeSigner();
    const { nostr } = makeNostr(10050);

    const result = await publishDefaultRelayListsWithSigner({ nostr, signer, clientName: '2140.wtf' });

    expect(result.relayListEvent?.kind).toBe(10002);
    expect(result.dmListEvent).toBeNull();
    expect(result.relayListError).toBeUndefined();
    expect(result.dmListError).toBeInstanceOf(Error);
  });

  it('reports a kind-10002 error without blocking kind 10050', async () => {
    const signer = makeSigner();
    const { nostr } = makeNostr(10002);

    const result = await publishDefaultRelayListsWithSigner({ nostr, signer, clientName: '2140.wtf' });

    expect(result.relayListEvent).toBeNull();
    expect(result.dmListEvent?.kind).toBe(10050);
    expect(result.relayListError).toBeInstanceOf(Error);
    expect(result.dmListError).toBeUndefined();
  });
});
