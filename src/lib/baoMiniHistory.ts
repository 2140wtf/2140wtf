import { baoApiFetch } from '@/lib/baoMarketApi';
import type { BaoMarket } from '@/lib/baoMarketParser';
import { buildSmjOutcomeIndex, resolveSmjOutcomeIndex } from '@/lib/smjOutcomeIds';

export interface MiniHistoryPoint {
  time: number;
  price: number;
}

interface PriceHistoryResponse {
  data?: { prices?: Array<{ timestamp: number; price: number }> };
}

interface SmjHistoryResponse {
  data?: { bets?: Array<{ outcome_id: string; amount_sats: number; created_at: number }> };
}

export async function fetchMiniMarketHistory(
  market: Pick<BaoMarket, 'marketId' | 'poolModel' | 'outcomes'>,
  signal?: AbortSignal,
): Promise<MiniHistoryPoint[]> {
  // Track the YES side for binary markets: the API's outcome order is not
  // guaranteed (85 live demo rows list NO first), and plotting outcomes[0]
  // put the NO curve under a card whose headline probability is YES.
  const primary = market.outcomes.find((outcome) => outcome.label.trim().toLowerCase() === 'yes')
    ?? market.outcomes[0];
  if (!primary) return [];

  if (market.poolModel === 'smj') {
    const response = await baoApiFetch(`/smj/${encodeURIComponent(market.marketId)}/history`, signal);
    const json = (await response.json()) as SmjHistoryResponse;
    if (market.outcomes.length < 2) return [];

    const primaryIndex = market.outcomes.indexOf(primary);
    if (primaryIndex < 0) return [];

    const index = buildSmjOutcomeIndex(market.outcomes);
    const pools = new Array<number>(market.outcomes.length).fill(0);
    const points: MiniHistoryPoint[] = [];
    for (const bet of json.data?.bets ?? []) {
      const position = resolveSmjOutcomeIndex(index, bet.outcome_id);
      if (position === undefined) continue;
      if (!Number.isFinite(bet.amount_sats) || bet.amount_sats <= 0) continue;
      if (!Number.isFinite(bet.created_at)) continue;

      pools[position] += bet.amount_sats;
      const total = pools.reduce((sum, amount) => sum + amount, 0);
      if (total > 0) {
        points.push({ time: bet.created_at, price: pools[primaryIndex] / total });
      }
    }
    return points;
  }

  const params = new URLSearchParams({ period: '7d', outcome_id: primary.id });
  const response = await baoApiFetch(
    `/markets/${encodeURIComponent(market.marketId)}/price-history?${params.toString()}`,
    signal,
  );
  const json = (await response.json()) as PriceHistoryResponse;
  return (json.data?.prices ?? [])
    .filter((point) => Number.isFinite(point.timestamp) && Number.isFinite(point.price))
    .map((point) => ({ time: point.timestamp, price: Math.max(0, Math.min(1, point.price)) }));
}
