import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';

import { useBaoTopPredictionMarkets } from '@/hooks/useBaoTopPredictionMarkets';
import { useBaoSmjOdds, withSmjOdds } from '@/hooks/useBaoSmjOdds';
import { BaoMarketDetailDialog } from '@/components/BaoMarketDetailDialog';
import { FailedReadState } from '@/components/FailedReadState';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/lib/formatNumber';
import { formatTimeLeft } from '@/lib/baoMarketTime';
import { orderBinaryOutcomes } from '@/lib/baoMarketOutcomes';
import type { BaoMarket } from '@/lib/baoMarketParser';

/** How often the visible page rotates to the next set of markets. */
const ROTATION_INTERVAL_MS = 45_000;
/** Markets shown per rotation. Three rich rows fit the default 400px widget. */
const MARKETS_PER_VIEW = 3;
/** How often the "updated Xs ago" label ticks. */
const CLOCK_INTERVAL_MS = 10_000;

function formatCategory(category: string): string {
  return category.replace(/[_-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function updatedLabel(dataUpdatedAt: number, nowMs: number): string {
  if (!dataUpdatedAt) return 'Live';
  const seconds = Math.max(0, Math.round((nowMs - dataUpdatedAt) / 1000));
  if (seconds < 5) return 'Live · just now';
  if (seconds < 60) return `Live · ${seconds}s ago`;
  return `Live · ${Math.floor(seconds / 60)}m ago`;
}

/**
 * Compact ₿AO MARKETS widget for the right sidebar.
 *
 * Shows the highest-volume active markets from the BAO API with live YES/NO
 * odds, volume and time left, rotating three at a time and refreshing every
 * 30 seconds. SMJ (parimutuel) odds come from the pool endpoint; AMM/DLC odds
 * come from the API price. Relay-only definitions (API outage) show no
 * fabricated 50/50 — odds are marked pending instead.
 */
export function PredictionMarketsWidget() {
  const {
    data: markets = [],
    isLoading,
    isFetching,
    isError,
    refetch,
    dataUpdatedAt,
  } = useBaoTopPredictionMarkets();
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const pageCount = Math.max(1, Math.ceil(markets.length / MARKETS_PER_VIEW));

  const displayedMarkets = useMemo(() => {
    const clampedPage = Math.min(pageIndex, pageCount - 1);
    const start = clampedPage * MARKETS_PER_VIEW;
    return markets.slice(start, start + MARKETS_PER_VIEW);
  }, [markets, pageIndex, pageCount]);

  // Live parimutuel odds for the visible SMJ markets, plus the open one even
  // if polling reorders it out of the visible slice.
  const smjIds = useMemo(() => {
    const ids = displayedMarkets
      .filter((market) => market.poolModel === 'smj')
      .map((market) => market.marketId);
    if (selectedMarketId) {
      const selected = markets.find((market) => market.marketId === selectedMarketId);
      if (selected?.poolModel === 'smj' && !ids.includes(selected.marketId)) {
        ids.push(selected.marketId);
      }
    }
    return ids;
  }, [displayedMarkets, markets, selectedMarketId]);
  const smjOdds = useBaoSmjOdds(smjIds, { refetchInterval: 30_000 });

  // Attach real odds. SMJ without a funded pool stays "pending" rather than
  // showing the API's stale 0.5 default; relay-only definitions have no odds.
  const rows = useMemo<Array<BaoMarket & { oddsAvailable: boolean }>>(
    () =>
      displayedMarkets.map((market) => {
        if (market.poolModel === 'smj') {
          return smjOdds[market.marketId]
            ? { ...withSmjOdds(market, smjOdds), oddsAvailable: true }
            : { ...market, oddsAvailable: false };
        }
        // API-mapped rows explicitly carry oddsAvailable: true; relay
        // definitions leave it undefined because they carry no prices.
        return { ...market, oddsAvailable: market.oddsAvailable === true };
      }),
    [displayedMarkets, smjOdds],
  );

  // Clamp the page index when the market list shrinks.
  useEffect(() => {
    setPageIndex((prev) => (prev >= pageCount ? 0 : prev));
  }, [pageCount]);

  // Rotate through markets. Pause while a market dialog is open so the
  // selected row (and therefore the dialog's live odds) stays mounted.
  useEffect(() => {
    if (selectedMarketId || markets.length <= MARKETS_PER_VIEW) return;
    const timer = setInterval(() => {
      setPageIndex((prev) => (prev + 1) % pageCount);
    }, ROTATION_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [markets.length, pageCount, selectedMarketId]);

  // The dialog reads from the full list, so polling can reorder the page
  // without making the market vanish (which used to freeze rotation forever).
  const selectedMarket = useMemo(() => {
    if (!selectedMarketId) return null;
    const market = markets.find((candidate) => candidate.marketId === selectedMarketId);
    if (!market) return null;
    if (market.poolModel === 'smj') {
      return smjOdds[market.marketId]
        ? { ...withSmjOdds(market, smjOdds), oddsAvailable: true }
        : { ...market, oddsAvailable: false };
    }
    return { ...market, oddsAvailable: market.oddsAvailable === true };
  }, [markets, selectedMarketId, smjOdds]);

  // Clear a selection whose market disappeared (ended / no longer active).
  useEffect(() => {
    if (selectedMarketId && !markets.some((market) => market.marketId === selectedMarketId)) {
      setSelectedMarketId(null);
    }
  }, [markets, selectedMarketId]);

  // Keep "updated Xs ago" honest without re-rendering on every tick.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  if (isLoading) {
    return (
      <div className="space-y-2 p-1">
        {Array.from({ length: MARKETS_PER_VIEW }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  if (markets.length === 0) {
    // The API fallback chain can reject outright; don't claim there are no
    // markets when the read failed.
    if (isError) {
      return (
        <FailedReadState
          message="Couldn't load prediction markets right now."
          onRetry={() => { void refetch(); }}
          isRetrying={isFetching}
          className="py-4"
        />
      );
    }
    return (
      <div className="p-1 text-xs text-muted-foreground">
        No markets found right now.
        {' '}
        <Link to="/bao/markets" className="text-primary hover:underline">
          View all markets
        </Link>
      </div>
    );
  }

  const nowSeconds = Math.floor(nowMs / 1000);

  return (
    <div className="space-y-2 p-1">
      {rows.map((market) => {
        const isBinary = market.outcomes.length === 2;
        // Match the YES/NO labels, not array position: a reversed binary
        // market used to display its NO price under the YES heading.
        const [yesOutcome, noOutcome] = isBinary
          ? orderBinaryOutcomes(market.outcomes)
          : [undefined, undefined];
        const yesPct = Math.round((yesOutcome?.probability ?? 0) * 100);
        const noPct = noOutcome
          ? Math.round((noOutcome.probability ?? 0) * 100)
          : 100 - yesPct;
        const topOutcomes = isBinary
          ? []
          : [...market.outcomes].sort((a, b) => b.probability - a.probability).slice(0, 2);

        return (
          <button
            key={market.marketId}
            type="button"
            onClick={() => setSelectedMarketId(market.marketId)}
            className={cn(
              'group w-full rounded-xl bg-secondary/40 p-3 text-left',
              'hover:bg-secondary/70 transition-colors',
            )}
          >
            <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              <span className="truncate">{formatCategory(market.category)}</span>
              <span className="shrink-0 font-normal normal-case tracking-normal text-muted-foreground">
                {formatTimeLeft(market.endTime, nowSeconds)}
              </span>
            </div>

            <p className="mt-1 text-sm font-semibold leading-snug line-clamp-2">
              {market.title}
            </p>

            {market.oddsAvailable && isBinary ? (
              <div className="mt-2 space-y-1">
                <div className="flex justify-between text-[11px] font-semibold tabular-nums">
                  <span className="text-amber-600 dark:text-amber-400">
                    {yesOutcome?.label ?? 'YES'} {yesPct}%
                  </span>
                  <span className="text-muted-foreground">
                    {noOutcome?.label ?? 'NO'} {noPct}%
                  </span>
                </div>
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="bg-amber-500 transition-[width] duration-500"
                    style={{ width: `${yesPct}%` }}
                  />
                  <div className="flex-1 bg-neutral-500/60" />
                </div>
              </div>
            ) : market.oddsAvailable && topOutcomes.length > 0 ? (
              <div className="mt-2 space-y-1">
                {topOutcomes.map((outcome) => (
                  <div key={outcome.id} className="flex items-center gap-2 text-[11px]">
                    <span className="min-w-0 flex-1 truncate">{outcome.label}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {Math.round(outcome.probability * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[11px] italic text-muted-foreground">
                Odds pending
              </p>
            )}

            <div className="mt-2 flex items-center justify-between gap-2 text-[10px] tabular-nums text-muted-foreground">
              <span className="truncate">
                {market.totalVolumeSats === undefined
                  // Relay fallback definitions carry no volume at all; saying
                  // "No volume yet" claimed a zero we never observed.
                  ? 'Volume unavailable'
                  : market.totalVolumeSats > 0
                    ? `${formatNumber(market.totalVolumeSats)} sats vol`
                    : 'No volume yet'}
              </span>
              {market.tradeCount !== undefined ? (
                <span>
                  {formatNumber(market.tradeCount)}{' '}
                  {market.tradeCount === 1 ? 'trade' : 'trades'}
                </span>
              ) : null}
            </div>
          </button>
        );
      })}

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => void refetch()}
          className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-primary transition-colors"
          aria-label="Refresh markets"
        >
          {isFetching ? (
            <RefreshCw className="size-3 animate-spin text-amber-500" />
          ) : (
            <span className="size-1.5 rounded-full bg-emerald-500" />
          )}
          {isFetching ? 'Updating…' : updatedLabel(dataUpdatedAt, nowMs)}
        </button>
        <Link
          to="/bao/markets"
          className="text-[11px] text-muted-foreground hover:text-primary transition-colors"
        >
          View all →
        </Link>
      </div>

      <BaoMarketDetailDialog
        market={selectedMarket}
        open={!!selectedMarket}
        onOpenChange={(open) => {
          if (!open) setSelectedMarketId(null);
        }}
      />
    </div>
  );
}
