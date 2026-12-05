import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';

import { fetchBaoMarketById } from '@/lib/baoMarketApi';
import { baoMarketNetwork } from '@/lib/baoRelayMarkets';
import type { SmjOutcomeLike } from '@/lib/smjOutcomeIds';

/**
 * Resolve the real display outcomes for each market id at most once.
 *
 * SMJ bets/positions name outcomes positionally (`opt0`, `opt1`) while
 * `/markets/:id` carries the labels the market actually shows (`YES`/`NO`,
 * or the categories of a categorical market). Each unique market id is a
 * separate query — deduplicated here, cached by React Query and sharing the
 * `['bao-market', network, id]` key with `useBaoMarket`, so opening the market
 * detail dialog reuses this fetch instead of issuing another one.
 *
 * Resolved market ids are all fetched together; this is one request per
 * distinct market the user holds a position in, never one per position.
 */
export function useBaoMarketOutcomeLabels(
  marketIds: readonly string[],
): ReadonlyMap<string, readonly SmjOutcomeLike[]> {
  const ids = useMemo(
    () => [...new Set(marketIds.map((id) => id.trim()).filter(Boolean))].sort(),
    [marketIds],
  );

  const queries = useQueries({
    queries: ids.map((marketId) => ({
      // Same key as useBaoMarket: one cache entry per market per network.
      queryKey: ['bao-market', baoMarketNetwork(), marketId],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchBaoMarketById(marketId, signal),
      staleTime: 5 * 60_000,
      retry: 1,
    })),
  });

  const labels = new Map<string, readonly SmjOutcomeLike[]>();
  ids.forEach((marketId, position) => {
    const outcomes = queries[position]?.data?.outcomes;
    if (outcomes && outcomes.length > 0) {
      labels.set(marketId, outcomes.map(({ id, label }) => ({ id, label })));
    }
  });
  return labels;
}
