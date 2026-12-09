import { useQuery } from '@tanstack/react-query';

import type { BaoMarket } from '@/lib/baoMarketParser';
import { baoApiFetch } from '@/lib/baoMarketApi';
import { baoMarketNetwork } from '@/lib/baoRelayMarkets';

export type PriceHistoryRange = '1H' | '1D' | '1W' | '1M' | 'ALL';

export interface PricePoint {
  /** Unix timestamp in seconds. */
  time: number;
  /** Probability in the range [0, 1]. */
  price: number;
}

interface ApiPricePoint {
  timestamp: number;
  price: number;
  volume: number;
}

interface PriceHistoryApiResponse {
  data: {
    market_id: string;
    outcome_id: string;
    period: string;
    prices: ApiPricePoint[];
  };
  meta?: unknown;
}


function rangeToPeriod(range: PriceHistoryRange): string {
  switch (range) {
    case '1H':
      return '1h';
    case '1D':
      return '24h';
    case '1W':
      return '7d';
    case '1M':
      return '30d';
    case 'ALL':
      return 'all';
  }
}

function normalizePrice(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : parseFloat(String(raw));
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, num));
}

function outcomeQueryIds(outcome: BaoMarket['outcomes'][number]): string[] {
  const ids: string[] = [];

  function add(id: string) {
    if (id && !ids.includes(id)) ids.push(id);
  }

  add(outcome.id);

  // Try the raw label (used by categorical markets).
  if (outcome.label && outcome.label !== outcome.id) {
    add(outcome.label);
  }

  // Binary market outcomes are labelled YES/NO; the API expects uppercase IDs.
  if (outcome.id.toUpperCase() !== outcome.id) {
    add(outcome.id.toUpperCase());
  }
  if (outcome.label && outcome.label.toUpperCase() !== outcome.label) {
    add(outcome.label.toUpperCase());
  }

  return ids;
}

async function fetchOutcomeHistory(
  marketId: string,
  outcomeId: string,
  period: string,
  signal: AbortSignal,
): Promise<PricePoint[]> {
  const params = new URLSearchParams({ period, outcome_id: outcomeId });
  // The old code built both URLs from baoPublicApiBase() (identical) and was
  // CORS-blocked on local dev origins, and could show demo history for a
  // testnet market. baoApiFetch picks the active network's base.
  const res = await baoApiFetch(
    `/markets/${encodeURIComponent(marketId)}/price-history?${params.toString()}`,
    signal,
  );
  const json = (await res.json()) as PriceHistoryApiResponse;
  const prices = json.data?.prices;
  if (!Array.isArray(prices)) {
    throw new Error('Invalid price history response: missing prices array');
  }

  return prices
    .filter((p) => typeof p.timestamp === 'number')
    .map((p) => ({
      time: p.timestamp,
      price: normalizePrice(p.price),
    }));
}

export function useBaoMarketPriceHistory(
  market: BaoMarket | null,
  range: PriceHistoryRange = 'ALL',
) {
  return useQuery<Record<string, PricePoint[]>>({
    queryKey: ['bao-market-price-history', baoMarketNetwork(), market?.marketId, range],
    queryFn: async ({ signal }) => {
      if (!market) return {};

      const period = rangeToPeriod(range);
      const result: Record<string, PricePoint[]> = {};
      let failedOutcomes = 0;

      await Promise.all(
        market.outcomes.map(async (outcome) => {
          const ids = outcomeQueryIds(outcome);
          let failures = 0;
          let notFoundOnly = true;

          for (const id of ids) {
            try {
              const points = await fetchOutcomeHistory(market.marketId, id, period, signal);
              if (points.length > 0) {
                result[outcome.label] = points;
                return;
              }
            } catch (error) {
              // Alias miss or outage — try the next candidate id.
              failures += 1;
              if (!String(error).includes('returned 404')) notFoundOnly = false;
            }
          }

          // Every candidate id failed. A 404 means this market simply has no
          // history (relay-only / DLC); only real failures are outages.
          if (ids.length > 0 && failures === ids.length && !notFoundOnly) {
            failedOutcomes += 1;
          }
        }),
      );

      // Every outcome failed. Surface the outage so the chart shows its error
      // state instead of claiming the market has no trade history.
      if (market.outcomes.length > 0 && failedOutcomes === market.outcomes.length) {
        throw new Error('Could not load market price history');
      }

      return result;
    },
    enabled: !!market,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    retry: false,
  });
}
