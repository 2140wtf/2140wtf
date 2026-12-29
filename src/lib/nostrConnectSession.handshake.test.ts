import { describe, expect, it } from 'vitest';
import { generateNostrConnectParams } from '@nostrify/react/login';
import { NPool, NSchema as n, NSecSigner } from '@nostrify/nostrify';
import type { NostrEvent, NostrFilter, NostrRelayEVENT } from '@nostrify/types';
import { generateSecretKey } from 'nostr-tools';

import { connectNostrConnect } from './nostrConnectSession';

type Queued = NostrRelayEVENT;

function matchesFilter(filter: NostrFilter, event: NostrEvent): boolean {
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false;
  if (filter.authors && !filter.authors.includes(event.pubkey)) return false;
  if (filter['#p'] && !filter['#p'].some((p) => event.tags.some((t) => t[0] === 'p' && t[1] === p))) return false;
  return true;
}

/** In-memory relay hub shared by every relay URL in the test pool. */
class FakeHub {
  private listeners = new Set<{ filter: NostrFilter; push: (event: NostrEvent) => void }>();
  private store: NostrEvent[] = [];

  addListener(listener: { filter: NostrFilter; push: (event: NostrEvent) => void }): void {
    this.listeners.add(listener);
    for (const event of this.store) {
      if (matchesFilter(listener.filter, event)) listener.push(event);
    }
  }

  removeListener(listener: { filter: NostrFilter; push: (event: NostrEvent) => void }): void {
    this.listeners.delete(listener);
  }

  publish(event: NostrEvent): void {
    this.store.push(event);
    for (const listener of [...this.listeners]) {
      if (matchesFilter(listener.filter, event)) listener.push(event);
    }
  }
}

class FakeRelay {
  constructor(private hub: FakeHub) {}

  async *req(filters: NostrFilter[], opts?: { signal?: AbortSignal }): AsyncIterable<NostrRelayEVENT> {
    const signal = opts?.signal;
    const queue: Queued[] = [];
    let wake: (() => void) | undefined;
    const listeners = filters.map((filter) => ({
      filter,
      push: (event: NostrEvent) => {
        queue.push(['EVENT', 'sub', event]);
        wake?.();
      },
    }));
    for (const listener of listeners) this.hub.addListener(listener);
    const onAbort = () => wake?.();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      while (!signal?.aborted) {
        if (queue.length > 0) {
          yield queue.shift()!;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        wake = undefined;
      }
    } finally {
      for (const listener of listeners) this.hub.removeListener(listener);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async event(event: NostrEvent): Promise<void> {
    this.hub.publish(event);
  }

  async query(filters: NostrFilter[]): Promise<NostrEvent[]> {
    const out: NostrEvent[] = [];
    for await (const msg of this.req(filters)) {
      if (msg[0] === 'EVENT') out.push(msg[2]);
    }
    return out;
  }

  close(): void {}
}

function makePool(hub: FakeHub): NPool {
  return new NPool({
    open: () => new FakeRelay(hub) as never,
    reqRouter: (filters) => new Map([['wss://relay.test/', filters]]),
    eventRouter: () => ['wss://relay.test/'],
  });
}

describe('connectNostrConnect handshake', () => {
  it('accepts the Amber nostrconnect ack and completes get_public_key', async () => {
    const hub = new FakeHub();
    const pool = makePool(hub);
    const params = generateNostrConnectParams(['wss://relay.test/']);

    // Simulated Amber: a separate connection key signs the NIP-46 replies,
    // exactly like Amber's application.localKey (not the user's account key).
    const connectionSigner = new NSecSigner(generateSecretKey());
    const connectionPubkey = await connectionSigner.getPublicKey();
    const accountSigner = new NSecSigner(generateSecretKey());
    const accountPubkey = await accountSigner.getPublicKey();

    const listener = new FakeRelay(hub);
    const listenerAbort = new AbortController();
    const amberLoop = (async () => {
      for await (const msg of listener.req(
        [{ kinds: [24133], '#p': [connectionPubkey] }],
        { signal: listenerAbort.signal },
      )) {
        if (msg[0] !== 'EVENT') continue;
        const event = msg[2];
        if (event.pubkey === connectionPubkey) continue;
        let decrypted: string;
        try {
          decrypted = await connectionSigner.nip44!.decrypt(event.pubkey, event.content);
        } catch {
          continue;
        }
        const request = n.json().pipe(n.connectRequest()).parse(decrypted);
        if (request.method !== 'get_public_key') continue;
        const replyBody = JSON.stringify({ id: request.id, result: accountPubkey });
        const reply = await connectionSigner.signEvent({
          kind: 24133,
          created_at: Math.floor(Date.now() / 1000),
          content: await connectionSigner.nip44!.encrypt(event.pubkey, replyBody),
          tags: [['p', event.pubkey]],
        });
        hub.publish(reply);
      }
    })();

    // Amber's ack: exactly the shape it publishes (no `error` field).
    const ackBody = JSON.stringify({ id: 'connect-ack', result: params.secret });
    const ack = await connectionSigner.signEvent({
      kind: 24133,
      created_at: Math.floor(Date.now() / 1000),
      content: await connectionSigner.nip44!.encrypt(params.clientPubkey, ackBody),
      tags: [['p', params.clientPubkey]],
    });
    hub.publish(ack);

    const statuses: string[] = [];
    const login = await connectNostrConnect(params, pool, {
      onStatus: (status) => statuses.push(status),
    });

    listenerAbort.abort();
    await amberLoop;

    expect(login.type).toBe('bunker');
    expect(login.pubkey).toBe(accountPubkey);
    expect(statuses).toContain('awaiting-connect');
    expect(statuses).toContain('getting-public-key');
  });
});
