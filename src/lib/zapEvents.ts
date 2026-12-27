import type { NostrEvent } from '@nostrify/nostrify';

import { parseBolt11Amount } from '@/lib/bolt11';
import { isNostrId } from '@/lib/nostrId';

/**
 * Lightweight zap receipt parsing helpers (no wallet/Cashu dependencies).
 *
 * Kept separate from useEventInteractions so feed/render code can parse zap
 * receipts without pulling the cashu-ts stack into the feed entry graph.
 */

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
