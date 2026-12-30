import type { NostrEvent } from '@nostrify/nostrify';
import type { NostrSigner } from '@nostrify/types';

import {
  defaultDmInboxRelayTags,
  defaultNip65RelayTags,
  defaultRelayListPublishRelays,
} from './appRelays';

/** Minimal group API needed to publish a bootstrap relay list. */
export interface DefaultRelayListPublishNostr {
  group(urls: string[]): {
    event(event: NostrEvent, opts?: { signal?: AbortSignal }): Promise<void>;
  };
}

export interface DefaultRelayListPublishResult {
  relayListEvent: NostrEvent | null;
  dmListEvent: NostrEvent | null;
  relayListError?: unknown;
  dmListError?: unknown;
}

const DEFAULT_PUBLISH_TIMEOUT_MS = 6_000;

/** Append the NIP-89 client tag and NIP-24 published_at marker. */
function bootstrapTags(base: string[][], clientName: string, createdAt: number): string[][] {
  return [...base, ['client', clientName], ['published_at', String(createdAt)]];
}

/**
 * Sign and publish a brand-new account's bootstrap relay lists with a known
 * signer:
 *
 * - kind 10002 (NIP-65): the 3-relay default NIP-65 list
 * - kind 10050 (NIP-17): the default DM inbox relay list
 *
 * Used during signup while the freshly-created nsec signer is available
 * directly — before the React account switch — so the new npub appears on
 * public relays and NIP-65 indexers immediately. Both publishes are bounded
 * and settled independently; one failure does not block the other.
 */
export async function publishDefaultRelayListsWithSigner(params: {
  nostr: DefaultRelayListPublishNostr;
  signer: NostrSigner;
  clientName: string;
  timeoutMs?: number;
}): Promise<DefaultRelayListPublishResult> {
  const { nostr, signer, clientName, timeoutMs = DEFAULT_PUBLISH_TIMEOUT_MS } = params;
  const relays = defaultRelayListPublishRelays();
  const createdAt = Math.floor(Date.now() / 1000);

  const publish = async (kind: number, tags: string[][]): Promise<NostrEvent> => {
    const event = await signer.signEvent({
      kind,
      content: '',
      tags: bootstrapTags(tags, clientName, createdAt),
      created_at: createdAt,
    });
    await nostr.group(relays).event(event, { signal: AbortSignal.timeout(timeoutMs) });
    return event;
  };

  const [relayListResult, dmListResult] = await Promise.allSettled([
    publish(10002, defaultNip65RelayTags()),
    publish(10050, defaultDmInboxRelayTags()),
  ]);

  const result: DefaultRelayListPublishResult = {
    relayListEvent: relayListResult.status === 'fulfilled' ? relayListResult.value : null,
    dmListEvent: dmListResult.status === 'fulfilled' ? dmListResult.value : null,
  };
  if (relayListResult.status === 'rejected') result.relayListError = relayListResult.reason;
  if (dmListResult.status === 'rejected') result.dmListError = dmListResult.reason;
  return result;
}
