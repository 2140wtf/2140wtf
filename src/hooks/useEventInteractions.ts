import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { isCustomEmoji, getCustomEmojiUrl } from '@/lib/customEmoji';
import { extractZapAmount, extractZapSender, extractZapMessage } from '@/lib/zapEvents';
import { isAddressableKind } from '@/lib/eventKinds';
import { parseNutzapEvent } from '@/lib/cashu/cashuNip60';
import { filterCommentSpamEvents } from '@/lib/feedUtils';

export { extractZapAmount, extractZapSender, extractZapMessage } from '@/lib/zapEvents';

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
