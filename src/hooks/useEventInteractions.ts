import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { isCustomEmoji, getCustomEmojiUrl } from '@/lib/customEmoji';
import { isNostrId } from '@/lib/nostrId';
import { parseBolt11Amount } from '@/lib/bolt11';
import { isAddressableKind } from '@/lib/eventKinds';
import { parseNutzapEvent } from '@/lib/cashu/cashuNip60';
import { filterCommentSpamEvents } from '@/lib/feedUtils';

export interface RepostEntry {
  eventId: string;
  pubkey: string;
  createdAt: number;
}

export interface ReactionEntry {
  /** The kind 7 reaction event's ID. */
  eventId: string;
  pubkey: string;
  emoji: string;
  /** For NIP-30 custom emojis, the image URL. */
  emojiUrl?: string;
  createdAt: number;
}

export interface ZapEntry {
  eventId: string;
  senderPubkey: string;
  amountSats: number;
  message: string;
  createdAt: number;
}

export interface QuoteEntry {
  pubkey: string;
  eventId: string;
  content: string;
  createdAt: number;
}

export interface EventInteractions {
  reposts: RepostEntry[];
  quotes: QuoteEntry[];
  reactions: ReactionEntry[];
  zaps: ZapEntry[];
}

/** Extracts the zap amount in millisatoshis from a kind 9735 zap receipt. */
export function extractZapAmount(event: NostrEvent): number {
  const amountTag = event.tags.find(([name]) => name === 'amount');
  if (amountTag?.[1]) {
    const msats = parseInt(amountTag[1], 10);
    if (!isNaN(msats) && msats > 0) return msats;
  }

  const descTag = event.tags.find(([name]) => name === 'description');
  if (descTag?.[1]) {
    try {
      const zapRequest = JSON.parse(descTag[1]);
      const reqAmountTag = zapRequest.tags?.find(([name]: [string]) => name === 'amount');
      if (reqAmountTag?.[1]) {
        const msats = parseInt(reqAmountTag[1], 10);
        if (!isNaN(msats) && msats > 0) return msats;
      }
    } catch {
      // Invalid JSON
    }
  }

  const bolt11Tag = event.tags.find(([name]) => name === 'bolt11');
  if (bolt11Tag?.[1]) {
    const msats = parseBolt11AmountMsats(bolt11Tag[1]);
    if (msats > 0) return msats;
  }

  return 0;
}

function parseBolt11AmountMsats(bolt11: string): number {
  // Delegate to the shared, property-fuzzed sats parser (round 24) and scale
  // to millisatoshis — the zap receipt's denomination. Delegation removes the
  // duplicated regex/multiplier table that drifted from the shared parser in
  // round 23 (different digit caps per copy = different acceptance per caller).
  // Overflow/precision degrade to 0, the caller's "unknown amount" sentinel.
  const sats = parseBolt11Amount(bolt11);
  if (sats === null) return 0;
  const msats = sats * 1000;
  return Number.isFinite(msats) && Math.abs(msats) <= Number.MAX_SAFE_INTEGER ? msats : 0;
}

/**
 * Extracts the sender pubkey from a kind 9735 zap receipt.
 *
 * Returns `''` (empty string sentinel) when the receipt has no usable sender
 * pubkey OR when the value present isn't a valid 64-char hex string. The
 * empty-string sentinel lets callers `useMemo` the result without dealing
 * with `undefined` while still being safely falsy at gate points like
 * `useAuthor(sender || undefined)`.
 */
export function extractZapSender(event: NostrEvent): string {
  // First check the P tag (uppercase) which NIP-57 specifies for sender pubkey
  const pTag = event.tags.find(([name]) => name === 'P');
  if (isNostrId(pTag?.[1])) return pTag![1];

  // Fall back to parsing the description (zap request) for the pubkey
  const descTag = event.tags.find(([name]) => name === 'description');
  if (descTag?.[1]) {
    try {
      const zapRequest = JSON.parse(descTag[1]);
      if (isNostrId(zapRequest?.pubkey)) return zapRequest.pubkey;
    } catch {
      // Invalid JSON
    }
  }

  return '';
}

/** Extracts the zap message from a kind 9735 zap receipt. */
export function extractZapMessage(event: NostrEvent): string {
  const descTag = event.tags.find(([name]) => name === 'description');
  if (descTag?.[1]) {
    try {
      const zapRequest = JSON.parse(descTag[1]);
      return zapRequest.content || '';
    } catch {
      // Invalid JSON
    }
  }
  return '';
}

/**
 * Fetches interaction events (reposts, quotes, reactions, zaps) for a given event.
 *
 * Pass the event itself (not just its id) when it may be addressable: zap
 * receipts for addressable targets (music tracks kind 36787, articles, …) are
 * often tagged with the `a` address only — no `e` tag — so an `#e`-only query
 * reports "no zaps" for content that demonstrably has them. See the `#a`
 * filter below (useOnchainZaps handles the same case for kind 8333).
 */
export function useEventInteractions(eventId: string | undefined, event?: NostrEvent) {
  const { nostr } = useNostr();

  const addrCoord = event && isAddressableKind(event.kind)
    ? `${event.kind}:${event.pubkey}:${event.tags.find(([n]) => n === 'd')?.[1] ?? ''}`
    : undefined;

  return useQuery<EventInteractions>({
    queryKey: ['event-interactions', eventId ?? '', addrCoord ?? ''],
    queryFn: async ({ signal }) => {
      if (!eventId) return { reposts: [], quotes: [], reactions: [], zaps: [] };

      const timeout = AbortSignal.timeout(5000);
      const combined = AbortSignal.any([signal, timeout]);

      // Single query with several filter objects — the relay handles them as OR.
      // 9321 (NIP-61 Nutzap) is a zap rail: without it a Cashu zap is invisible
      // in the Zaps tab even though the sender's success screen reported it.
      const filters: NostrFilter[] = [
        { kinds: [6, 16, 7, 9735, 9321], '#e': [eventId], limit: 50 },
        { kinds: [1], '#q': [eventId], limit: 20 },
      ];
      if (addrCoord) {
        filters.push({ kinds: [9735, 9321], '#a': [addrCoord], limit: 50 });
      }

      const allEvents = await nostr.query(filters, { signal: combined });

      // A receipt can match both the `#e` and the `#a` filter — count it once.
      const byId = new Map<string, NostrEvent>();
      for (const event of allEvents) byId.set(event.id, event);
      const uniqueEvents = [...byId.values()];

      const eTagEvents = uniqueEvents.filter(e => e.kind !== 1 || e.tags.some(([n, v]) => n === 'e' && v === eventId));
      // Quoted posts render inline in the Quotes tab, so they need the same
      // phishing/coordinated-spam checks as feed content.
      const qTagEvents = filterCommentSpamEvents(
        uniqueEvents.filter(e => e.kind === 1 && e.tags.some(([n, v]) => n === 'q' && v === eventId)),
      );

      const reposts: RepostEntry[] = [];
      const quotes: QuoteEntry[] = [];
      const reactions: ReactionEntry[] = [];
      const zaps: ZapEntry[] = [];

      for (const e of eTagEvents) {
        switch (e.kind) {
          case 6:
          case 16:
            reposts.push({
              eventId: e.id,
              pubkey: e.pubkey,
              createdAt: e.created_at,
            });
            break;
          case 7: {
            const rawEmoji = e.content.trim();
            const emoji = (rawEmoji === '+' || rawEmoji === '') ? '👍' : rawEmoji;
            const isCustom = isCustomEmoji(emoji);
            const emojiUrl = isCustom ? getCustomEmojiUrl(emoji, e.tags) : undefined;
            // Skip malformed custom emoji reactions (shortcode without emoji tag)
            if (isCustom && !emojiUrl) break;
            reactions.push({
              eventId: e.id,
              pubkey: e.pubkey,
              emoji,
              emojiUrl,
              createdAt: e.created_at,
            });
            break;
          }
          case 9735: {
            const msats = extractZapAmount(e);
            const senderPubkey = extractZapSender(e);
            if (msats > 0 && senderPubkey) {
              zaps.push({
                eventId: e.id,
                senderPubkey,
                amountSats: Math.floor(msats / 1000),
                message: extractZapMessage(e),
                createdAt: e.created_at,
              });
            }
            break;
          }
          case 9321: {
            // NIP-61 Nutzap: the amount lives in the enclosed Cashu proofs
            // (sats), and parseNutzapEvent rejects unsigned/malformed events.
            const nutzap = parseNutzapEvent(e);
            if (nutzap && nutzap.amount > 0) {
              zaps.push({
                eventId: e.id,
                senderPubkey: nutzap.sender,
                amountSats: nutzap.amount,
                message: e.content,
                createdAt: e.created_at,
              });
            }
            break;
          }
        }
      }

      for (const e of qTagEvents) {
        quotes.push({
          pubkey: e.pubkey,
          eventId: e.id,
          content: e.content,
          createdAt: e.created_at,
        });
      }

      // Sort by most recent first
      reposts.sort((a, b) => b.createdAt - a.createdAt);
      quotes.sort((a, b) => b.createdAt - a.createdAt);
      reactions.sort((a, b) => b.createdAt - a.createdAt);
      zaps.sort((a, b) => b.amountSats - a.amountSats); // Sort zaps by amount (largest first)

      return { reposts, quotes, reactions, zaps };
    },
    enabled: !!eventId,
    staleTime: 60 * 1000,
  });
}
