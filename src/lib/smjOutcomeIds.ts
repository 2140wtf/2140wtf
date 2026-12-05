/**
 * SMJ bet outcome ids are not stable across the API surface.
 *
 * `/markets/:id` returns outcomes as `YES`/`NO` for some markets and
 * `opt0`/`opt1` for others, while `/smj/:id/history` bets consistently use
 * `opt<N>` (the option's position). Matching bets against only the market's
 * outcome id therefore produced an empty chart for every `YES`/`NO` market
 * even when it had hundreds of bets.
 *
 * This index accepts all three spellings: the outcome id, its label, and its
 * positional `opt<N>` alias. Real ids win over the positional alias.
 */
export interface SmjOutcomeLike {
  id: string;
  label: string;
}

export function buildSmjOutcomeIndex(
  outcomes: readonly SmjOutcomeLike[],
): Map<string, number> {
  const index = new Map<string, number>();

  // Pass 1: real ids and labels win.
  outcomes.forEach((outcome, position) => {
    for (const raw of [outcome.id, outcome.label]) {
      const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (key && !index.has(key)) index.set(key, position);
    }
  });

  // Pass 2: positional aliases only fill gaps (YES/NO markets, where bets
  // still say opt0/opt1).
  outcomes.forEach((_outcome, position) => {
    const key = `opt${position}`;
    if (!index.has(key)) index.set(key, position);
  });

  return index;
}

export function resolveSmjOutcomeIndex(
  index: ReadonlyMap<string, number>,
  outcomeId: unknown,
): number | undefined {
  const key = typeof outcomeId === 'string' ? outcomeId.trim().toLowerCase() : '';
  return key ? index.get(key) : undefined;
}

/**
 * Human fallback for an outcome id we could not match to a market's outcomes.
 *
 * `opt<N>` is the API's zero-based positional alias, so `opt0` is the first
 * option (`Option 1`). Labelling it as an option is honest — guessing YES/NO
 * would show the user the wrong side. Anything else is shown verbatim.
 */
export function formatSmjOutcomeFallback(outcomeId: unknown): string {
  const raw = typeof outcomeId === 'string' ? outcomeId.trim() : '';
  const positional = /^opt(\d+)$/i.exec(raw);
  if (positional) {
    const position = Number(positional[1]);
    if (Number.isSafeInteger(position) && position >= 0) return `Option ${position + 1}`;
  }
  return raw;
}

/**
 * Display label for an SMJ bet/position outcome id.
 *
 * Resolves `opt0`/`opt1` through the market's real outcomes by index — never
 * by assuming `opt0` means YES, because categorical markets share the same
 * positional ids. When the market (or the id) cannot be resolved, falls back to
 * a clearly-labelled option (`Option 1`) or the raw id.
 */
export function resolveSmjOutcomeLabel(
  outcomes: readonly SmjOutcomeLike[] | null | undefined,
  outcomeId: unknown,
): string {
  return tryResolveSmjOutcomeLabel(outcomes, outcomeId) ?? formatSmjOutcomeFallback(outcomeId);
}

/**
 * Resolve to the market's real display label, or `null` when the market or id
 * cannot be matched.
 *
 * Callers that feed a preselection must use this strict form: an unresolved
 * label is NOT the same as "no preference", and silently selecting the first
 * outcome can pick the opposite side of the bet.
 */
export function tryResolveSmjOutcomeLabel(
  outcomes: readonly SmjOutcomeLike[] | null | undefined,
  outcomeId: unknown,
): string | null {
  if (!outcomes || outcomes.length === 0) return null;
  const position = resolveSmjOutcomeIndex(buildSmjOutcomeIndex(outcomes), outcomeId);
  const label = position === undefined ? undefined : outcomes[position]?.label?.trim();
  return label || null;
}
