import type { NostrEvent } from '@nostrify/nostrify';

// ============================================================================
// NIP-85 Trusted Assertions — Web-of-Trust ranks for the feed filter.
//
// GrapeRank/Brainstorm providers publish kind-30382 addressable events whose
// `d` tag is the scored pubkey and whose `rank` tag is an integer 0..100.
//
// NIP-85 scores are PERSONALIZED: each observer has a provider pubkey that
// signs cards from that observer's perspective. The client must therefore
// query ONE provider — the viewer's own (kind 10040) or the house provider
// for guests — never median every provider on the relay, which blends
// unrelated perspectives into a rank nobody assigned.
//
// Pubkeys with no assertion have no entry in the returned map; callers
// treat them as rank 0 ("unknown") when filtering.
// ============================================================================

/**
 * Brainstorm's "house" trust provider: the perspective used for logged-out
 * visitors and for users who have not adopted a NIP-85 provider yet.
 *
 * NIP-85 scores are *personalized*: each observer has a provider pubkey that
 * signs the kind-30382 cards for that observer. Querying every provider and
 * taking a median invents a rank no one assigned, so the app asks for one
 * provider's cards instead. `scores.brainstorm.world` is Brainstorm's own
 * scores relay; `nip85.brainstorm.world` replicates a subset.
 */
export const HOUSE_TRUST_PROVIDER: WotTrustProvider = {
  pubkey: '78ed0837eba0ba244384195ce41d2a21575476a8e99e43f02d6e9729860e29e6',
  relay: 'wss://scores.brainstorm.world',
};

/** Relays that carry the house provider's cards, most-specific first. */
export const HOUSE_TRUST_RELAYS = [
  'wss://scores.brainstorm.world',
  'wss://nip85.brainstorm.world',
] as const;

/** NIP-85 Trusted Assertion kind. */
export const NIP85_KIND = 30382;

/** Kind 10040: the viewer's list of trusted assertion providers. */
export const TRUST_PROVIDER_LIST_KIND = 10040;

/** A provider of personalized NIP-85 ranks: who signs the cards, and where. */
export interface WotTrustProvider {
  pubkey: string;
  relay: string;
}

/**
 * Read the viewer's `30382:rank` provider from their kind 10040.
 *
 * NIP-85 tag shape: `["30382:rank", "<provider pubkey>", "<relay url>"]`.
 * Returns null when the event has no usable rank provider.
 */
export function parseTrustProvider(
  event: Pick<NostrEvent, 'kind' | 'tags'> | null | undefined,
): WotTrustProvider | null {
  if (!event || event.kind !== TRUST_PROVIDER_LIST_KIND) return null;
  for (const [tag, pubkey, relay] of event.tags) {
    if (tag !== '30382:rank') continue;
    if (!pubkey || !HEX_64.test(pubkey)) continue;
    if (!relay || !/^wss:\/\//i.test(relay)) continue;
    return { pubkey, relay };
  }
  return null;
}

/** Maximum authors scored per feed render — bounds relay filter sizes. */
export const WOT_MAX_AUTHORS = 500;

/** `#d` values per relay filter — keeps each query well under relay limits. */
export const WOT_CHUNK_SIZE = 100;

const HEX_64 = /^[0-9a-f]{64}$/;

/** Median of a non-empty list, rounded to an integer. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value);
}

/**
 * Collapse kind-30382 assertion events into a `Map<pubkey, rank 0..100>`.
 *
 * Malformed events are dropped: wrong kind, missing/invalid `d` tag, or a
 * missing/non-numeric `rank` tag (many assertions carry only stats such as
 * follower counts). Ranks are clamped to 0..100 and the per-pubkey score is
 * the median across provider assertions.
 */
export function parseRankAssertions(events: NostrEvent[]): Map<string, number> {
  const byPubkey = new Map<string, number[]>();

  for (const event of events) {
    if (event.kind !== NIP85_KIND) continue;
    const d = event.tags.find(([name]) => name === 'd')?.[1];
    if (!d || !HEX_64.test(d)) continue;
    const rankRaw = event.tags.find(([name]) => name === 'rank')?.[1];
    if (rankRaw === undefined) continue;
    const rank = Number(rankRaw);
    if (!Number.isFinite(rank)) continue;
    const clamped = Math.min(100, Math.max(0, Math.round(rank)));
    const list = byPubkey.get(d);
    if (list) {
      list.push(clamped);
    } else {
      byPubkey.set(d, [clamped]);
    }
  }

  const result = new Map<string, number>();
  for (const [pubkey, ranks] of byPubkey) {
    result.set(pubkey, median(ranks));
  }
  return result;
}

/** Split a pubkey list into fixed-size chunks for batched `#d` filters. */
export function chunkPubkeys(pubkeys: string[], size: number = WOT_CHUNK_SIZE): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < pubkeys.length; i += size) {
    chunks.push(pubkeys.slice(i, i + size));
  }
  return chunks;
}
