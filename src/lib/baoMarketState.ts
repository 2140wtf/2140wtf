import type { BaoMarket } from './baoMarketParser';

/**
 * Market lifecycle helpers shared by the grid, trade module and widgets.
 *
 * The markets API uses `active`, `expired`, `resolved`, `pending`,
 * `cancelled` and `rejected_quality` (verified live on demo + testnet). Only
 * active rows are tradable; only resolved/expired rows belong behind the
 * "Show resolved" toggle. Pending, cancelled and rejected rows were never
 * tradable and must not be presented as settled markets that merely ended.
 */

/** Status values that mean the market is settled/closed (not merely open). */
const CLOSED_MARKET_STATES = new Set(['resolved', 'expired', 'ended']);

function normalizeState(state: string | null | undefined): string {
  return (state ?? '').trim().toLowerCase();
}

/** True when the API reports a settled/closed market. */
export function isClosedMarketState(state: string | null | undefined): boolean {
  return CLOSED_MARKET_STATES.has(normalizeState(state));
}

/** True when the market can still accept a trade at `nowSeconds`. */
export function isMarketOpen(
  market: Pick<BaoMarket, 'state' | 'endTime'>,
  nowSeconds: number,
): boolean {
  if (normalizeState(market.state) !== 'active') return false;
  return !(market.endTime > 0 && market.endTime < nowSeconds);
}

/**
 * Whether a market belongs in the grid for the current "Show resolved"
 * setting. Open markets are always listed; settled/closed markets only when
 * the toggle is on. Pending/cancelled/rejected markets are never listed.
 */
export function isMarketListed(
  market: Pick<BaoMarket, 'state' | 'endTime'>,
  showResolved: boolean,
  nowSeconds: number,
): boolean {
  if (isMarketOpen(market, nowSeconds)) return true;
  return showResolved && isClosedMarketState(market.state);
}

/**
 * Human label for a market's current state, including the winning outcome
 * when resolved. Cards and the detail dialog use this so a closed market
 * never still reads as an open market with Buy buttons.
 */
export function marketStatusLabel(
  market: Pick<BaoMarket, 'state' | 'resolution' | 'outcomes'>,
): string {
  const state = normalizeState(market.state);
  if (state === 'resolved') {
    const resolution = normalizeState(market.resolution);
    const winner = resolution
      ? market.outcomes.find(
          (outcome) =>
            normalizeState(outcome.id) === resolution ||
            normalizeState(outcome.label) === resolution,
        )
      : undefined;
    return winner ? `Resolved: ${winner.label}` : 'Resolved';
  }
  if (state === 'expired' || state === 'ended') return 'Ended';
  if (state === 'pending') return 'Pending';
  if (state === 'cancelled') return 'Cancelled';
  if (state === 'rejected_quality') return 'Rejected';
  return 'Trading closed';
}
