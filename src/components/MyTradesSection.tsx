import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, TrendingUp, TrendingDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useBaoMarketOutcomeLabels } from '@/hooks/useBaoMarketOutcomeLabels';
import { useBaoPositions } from '@/hooks/useBaoPositions';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import type { BaoPosition } from '@/lib/baoWalletApi';
import { cn } from '@/lib/utils';
import type { BaoMarket } from '@/lib/baoMarketParser';
import { formatPositionPercentage } from '@/lib/baoPositionFormat';
import { resolveSmjOutcomeLabel, tryResolveSmjOutcomeLabel } from '@/lib/smjOutcomeIds';

function formatSats(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString() : '—';
}

function isSmjPosition(position: BaoPosition): boolean {
  return position.pool_model === 'smj';
}

interface MyTradesSectionProps {
  /**
   * Open a market (same dialog as the grid).
   *
   * `outcomeLabel` is the position's resolved display label, or `null` when it
   * could not be resolved. Callers must NOT fall back to the first outcome in
   * the `null` case: that can preselect the opposite side of the bet.
   */
  onOpenMarket: (market: BaoMarket | null, position: BaoPosition, outcomeLabel: string | null) => void;
}

/**
 * "My trades" — the logged-in user's open positions on bao.markets, above
 * the market grid. Each row links into the market detail. Hidden entirely
 * when logged out or when there are no positions yet.
 */
export function MyTradesSection({ onOpenMarket }: MyTradesSectionProps) {
  const { user } = useCurrentUser();
  const positions = useBaoPositions();
  const [expanded, setExpanded] = useState(true);

  const list = useMemo(() => positions.data ?? [], [positions.data]);
  // SMJ bets carry positional `opt<N>` ids; fetch each distinct market once so
  // rows can show the market's real outcome label instead of the raw id.
  const smjMarketIds = useMemo(
    () => list.filter(isSmjPosition).map((position) => position.market_id),
    [list],
  );
  const outcomesByMarket = useBaoMarketOutcomeLabels(smjMarketIds);

  if (!user) return null;
  if (positions.isSuccess && list.length === 0) return null;

  return (
    <div className="rounded-xl border border-border bg-card">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="text-sm font-semibold flex-1">
          My trades
          {list.length > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {list.length} open position{list.length === 1 ? '' : 's'}
            </span>
          )}
        </span>
        {positions.isFetching && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
        {expanded ? <ChevronUp className="size-4 text-muted-foreground" /> : <ChevronDown className="size-4 text-muted-foreground" />}
      </button>

      {expanded && (
        <div className="px-3 pb-3 space-y-2">
          {positions.isLoading ? (
            <p className="px-1 py-2 text-sm text-muted-foreground">Loading your positions…</p>
          ) : positions.isError ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              Couldn't load your positions from bao.markets.
            </p>
          ) : (
            list.map((position) => {
              const outcomes = isSmjPosition(position)
                ? outcomesByMarket.get(position.market_id)
                : undefined;
              // Display can honestly fall back to "Option N"; the dialog
              // preselection cannot — an unresolved side must stay unselected.
              const displayLabel = isSmjPosition(position)
                ? resolveSmjOutcomeLabel(outcomes, position.outcome_id)
                : position.outcome_id;
              const preselectLabel = isSmjPosition(position)
                ? tryResolveSmjOutcomeLabel(outcomes, position.outcome_id)
                : position.outcome_id;

              return (
                <PositionRow
                  key={`${position.market_id}:${position.outcome_id}`}
                  position={position}
                  outcomeLabel={displayLabel}
                  onOpen={() => onOpenMarket(null, position, preselectLabel)}
                />
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function PositionRow({ position, outcomeLabel, onOpen }: { position: BaoPosition; outcomeLabel: string; onOpen: () => void }) {
  const pnl = position.unrealized_pnl;
  const isSmj = isSmjPosition(position);
  const pnlPositive = Number.isFinite(pnl) && pnl >= 0;
  const entryPct = formatPositionPercentage(position.avg_price);
  const currentPct = formatPositionPercentage(position.current_price);

  return (
    <Button
      variant="outline"
      className="w-full h-auto justify-start gap-3 px-3 py-2.5 text-left"
      onClick={onOpen}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug line-clamp-1">
          {position.market_title ?? position.market_id}
        </p>
        <p className="text-[11px] text-muted-foreground mt-0.5">
          {isSmj && (
            <span
              className="font-medium text-primary"
              title="Everyone's bets go into one shared pot; winnings are split in proportion to each stake."
            >
              Pool bet ·{' '}
            </span>
          )}
          {outcomeLabel} · {formatSats(position.size)} sats @ {entryPct}
          {` → ${currentPct}`}
        </p>
      </div>
      <span
        className={cn(
          'flex items-center gap-1 text-xs font-semibold tabular-nums shrink-0',
          pnlPositive ? 'text-green-600 dark:text-green-400' : 'text-destructive',
        )}
      >
        {pnlPositive ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
        {pnlPositive ? '+' : ''}{formatSats(pnl)}
      </span>
    </Button>
  );
}
