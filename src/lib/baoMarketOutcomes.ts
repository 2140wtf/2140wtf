import type { BaoMarketOutcome } from './baoMarketParser';

/**
 * Resolve a binary market's YES and NO outcomes by LABEL, not array order.
 *
 * The API's outcome order is not guaranteed: demo SMJ rows are `opt0/opt1`,
 * testnet rows are `YES/NO`, and relay-created markets can list them in any
 * order. Binding the card's "YES %" and Buy buttons to `outcomes[0]` made a
 * reversed market show the NO price as YES and offer the wrong side to buy.
 * Falls back to positional order for non-YES/NO binary labels.
 */
export function orderBinaryOutcomes(
  outcomes: readonly BaoMarketOutcome[],
): [BaoMarketOutcome | undefined, BaoMarketOutcome | undefined] {
  if (outcomes.length !== 2) return [undefined, undefined];

  const yes = outcomes.find((outcome) => outcome.label.trim().toLowerCase() === 'yes');
  const no = outcomes.find((outcome) => outcome.label.trim().toLowerCase() === 'no');
  if (yes && no) return [yes, no];

  return [outcomes[0], outcomes[1]];
}
