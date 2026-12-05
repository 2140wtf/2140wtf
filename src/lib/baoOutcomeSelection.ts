import type { BaoMarketOutcome } from '@/lib/baoMarketParser';

/**
 * Which outcome to select when a trade module opens.
 *
 * - `undefined` — no preference (opening market details): keep the historical
 *   first-outcome default.
 * - `null` or blank — the caller knows the user bet a side but could not
 *   resolve which one: leave nothing selected instead of silently picking the
 *   first outcome, which can be the opposite side.
 * - string — match by display label or outcome id; an unmatched value leaves
 *   nothing selected for the same reason.
 */
export function resolveInitialOutcomeIndex(
  outcomes: readonly BaoMarketOutcome[],
  initialOutcomeLabel: string | null | undefined,
): number | null {
  if (initialOutcomeLabel === undefined) return outcomes.length > 0 ? 0 : null;

  const wanted = initialOutcomeLabel?.trim().toLowerCase();
  if (!wanted) return null;

  const index = outcomes.findIndex(
    (outcome) =>
      outcome.label.trim().toLowerCase() === wanted
      || outcome.id.trim().toLowerCase() === wanted,
  );
  return index >= 0 ? index : null;
}
