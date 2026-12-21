import type { NostrEvent } from '@nostrify/nostrify';

import { addCalendarDays, KIND_CALENDAR_DATE } from '@/lib/nip29';

export interface LegacyCalendarEndFix {
  /** The corrective exclusive end date (`YYYY-MM-DD`). */
  end: string;
  /** Tags for the replacement event (same d, updated end, published_at preserved). */
  tags: string[][];
}

/**
 * Build the corrective replacement for an author's legacy all-day calendar
 * event.
 *
 * NIP-52's date-only `end` is exclusive. The old 2140 dialog saved the picked
 * inclusive end directly, so an event meant to run through Dec 13 was stored
 * with `end = 2026-12-13`, which readers show as ending Dec 12. The stored
 * event cannot tell us which convention the author meant, so this is only
 * EVER applied after the author explicitly confirms it; nothing shifts
 * automatically.
 */
export function buildLegacyCalendarEndFix(
  event: NostrEvent,
  authorPubkey: string | undefined,
): LegacyCalendarEndFix | null {
  if (!authorPubkey || event.pubkey !== authorPubkey) return null;
  if (event.kind !== KIND_CALENDAR_DATE) return null;

  const end = event.tags.find((t) => t[0] === 'end')?.[1];
  if (!end) return null;
  const corrected = addCalendarDays(end, 1);
  if (!corrected) return null;

  // Keep the author's published_at (the publish hook otherwise copies it from
  // `prev`; we keep it here for the tag set as well) and every other tag;
  // replace only `end`.
  const tags = event.tags.filter((t) => t[0] !== 'end');
  tags.push(['end', corrected]);
  return { end: corrected, tags };
}
