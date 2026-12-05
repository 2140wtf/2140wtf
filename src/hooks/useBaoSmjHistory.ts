import { useQuery } from '@tanstack/react-query';

import type { PricePoint } from '@/hooks/useBaoMarketPriceHistory';
import { baoApiFetch } from '@/lib/baoMarketApi';
import { baoMarketNetwork } from '@/lib/baoRelayMarkets';
import { buildSmjOutcomeIndex, resolveSmjOutcomeIndex } from '@/lib/smjOutcomeIds';

interface SmjBet {
  outcome_id: string;
  amount_sats: number;
  created_at: number;
}

interface SmjHistoryResponse {
  data?: { bets?: SmjBet[] };
}

/** The id -> label mapping SMJ bets carry (`opt0` -> `YES`). */
export interface SmjOutcomeRef {
  id: string;
  label: string;
}

/**
 * Build a REAL parimutuel odds curve for an SMJ market from its public bet
 * feed: accumulate pool_sats per outcome over time; at each bet, price =
 * pool[outcome] / total_pool. Returns per-outcome-label series keyed by the
 * lowercased label (matching the chart's outcome labels). Empty when there
 * are no bets (or the route isn't deployed).
 *
 * Bets name the API option id (`opt0`/`opt1`), not the display label
 * (`YES`/`NO`). Matching by label silently produced an empty chart for every
 * SMJ market; translate through the market's outcomes instead.
 */
export function buildSmjHistory(
  bets: readonly SmjBet[],
  outcomes: readonly SmjOutcomeRef[],
): Record<string, PricePoint[]> {
  const index = buildSmjOutcomeIndex(outcomes);
  if (outcomes.length < 2) return {};

  const labels = outcomes.map((o) => o.label.trim().toLowerCase());
  const pools = new Array<number>(outcomes.length).fill(0);
  const series = new Map<string, PricePoint[]>();
  labels.forEach((label) => { if (label && !series.has(label)) series.set(label, []); });

  for (const bet of bets) {
    const position = resolveSmjOutcomeIndex(index, bet.outcome_id);
    if (position === undefined) continue;
    if (!Number.isFinite(bet.amount_sats) || bet.amount_sats <= 0) continue;
    if (!Number.isFinite(bet.created_at)) continue;

    pools[position] += bet.amount_sats;
    const total = pools.reduce((sum, sats) => sum + sats, 0);
    if (total <= 0) continue;

    labels.forEach((label, i) => {
      if (label) series.get(label)!.push({ time: bet.created_at, price: pools[i] / total });
    });
  }

  return Object.fromEntries(series);
}

/**
 * Live SMJ (parimutuel) odds history keyed by lowercased outcome label.
 * `outcomes` must carry both the API id and the display label.
 */
export function useBaoSmjHistory(
  marketId: string | undefined,
  outcomes: readonly SmjOutcomeRef[],
) {
  const outcomeKey = outcomes.map((o) => `${o.id}:${o.label}`).join(',');

  return useQuery<Record<string, PricePoint[]>>({
    queryKey: ['bao-smj-history', baoMarketNetwork(), marketId, outcomeKey],
    enabled: !!marketId && outcomes.length >= 2,
    staleTime: 30_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      // Network-aware: the old hardcoded demo base fed demo bets into testnet
      // charts. baoApiFetch also applies the API circuit breaker and local proxy.
      let res: Response;
      try {
        res = await baoApiFetch(`/smj/${encodeURIComponent(marketId!)}/history`, signal);
      } catch {
        return {};
      }
      const json = (await res.json()) as SmjHistoryResponse;
      return buildSmjHistory(json.data?.bets ?? [], outcomes);
    },
  });
}
