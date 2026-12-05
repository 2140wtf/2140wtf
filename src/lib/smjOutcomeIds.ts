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
