import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { BaoMarketChart } from '@/components/BaoMarketChart';
import { BaoExpressTrade } from '@/components/BaoExpressTrade';
import { cn } from '@/lib/utils';
import { openUrl } from '@/lib/downloadFile';
import { baoMarketWebUrl, getBaoNetwork } from '@/lib/baoNetwork';
import { baoMarketNetwork } from '@/lib/baoRelayMarkets';
import { marketStatusLabel } from '@/lib/baoMarketState';
import { formatMarketEndUtc } from '@/lib/marketEnd';
import type { BaoMarket } from '@/lib/baoMarketParser';

function formatDate(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatProbability(prob: number): string {
  if (!Number.isFinite(prob)) return '—';
  return `${Math.round(prob * 100)}%`;
}

function getOutcomeColor(label: string): { text: string; indicator?: string } {
  const normalized = label.trim().toLowerCase();
  if (normalized === 'yes') {
    return { text: 'text-green-500', indicator: 'bg-green-500' };
  }
  if (normalized === 'no') {
    return { text: 'text-[var(--2140-bitcoin)]' };
  }
  return { text: 'text-muted-foreground' };
}

function truncatePubkey(pubkey: string | null | undefined): string {
  if (!pubkey) return '—';
  if (pubkey.length <= 12) return pubkey;
  return `${pubkey.slice(0, 6)}…${pubkey.slice(-6)}`;
}

interface BaoMarketDetailDialogProps {
  market: BaoMarket | null;
  /**
   * Outcome to preselect in the trade module.
   * `undefined` = no preference; `null` = an unresolvable side (leave the
   * trade module unselected instead of guessing).
   */
  initialOutcomeLabel?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function BaoMarketDetailDialog({
  market,
  initialOutcomeLabel,
  open,
  onOpenChange,
}: BaoMarketDetailDialogProps) {
  const [showChart, setShowChart] = useState(false);
  const queryClient = useQueryClient();
  const network = getBaoNetwork();
  const marketId = market?.marketId;

  // A new market opens collapsed; the chart toggle is per-market.
  useEffect(() => {
    setShowChart(false);
  }, [marketId]);

  if (!market) return null;

  // Relay-only definitions and SMJ pools with no funded bets have no real
  // odds. The API ships a stale 0.5 default in that case; showing it as 50%
  // directly contradicts the card's "Odds unavailable" badge.
  const oddsAvailable = market.oddsAvailable !== false;
  const closed = market.state.trim().toLowerCase() !== 'active';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{market.title}</DialogTitle>
          <DialogDescription className="sr-only">
            Market details for {market.title}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {market.description || 'No description provided.'}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{market.category}</Badge>
            <Badge variant="outline">{market.type}</Badge>
            {closed && (
              <Badge variant="outline" data-testid="market-status-badge">
                {marketStatusLabel(market)}
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <span className="text-muted-foreground block">Ends</span>
              <span>{formatMarketEndUtc(market.endTime)}</span>
            </div>
            <div>
              <span className="text-muted-foreground block">Created</span>
              <span>{formatDate(market.createdAt)}</span>
            </div>
            <div className="col-span-2">
              <span className="text-muted-foreground block">Creator</span>
              <span className="font-mono text-xs">{truncatePubkey(market.creatorPubkey)}</span>
            </div>
          </div>

          {/* Express Trade — the fast path. Orders go to the bao.markets
              API with the user's signer, no separate login needed. */}
          <BaoExpressTrade
            market={market}
            initialOutcomeLabel={initialOutcomeLabel}
            onTraded={() => {
              void queryClient.invalidateQueries({
                queryKey: ['bao-market', baoMarketNetwork(), market.marketId],
              });
              void queryClient.invalidateQueries({
                queryKey: ['bao-smj-odds', baoMarketNetwork(), market.marketId],
              });
              void queryClient.invalidateQueries({ queryKey: ['bao-prediction-markets'] });
              void queryClient.invalidateQueries({ queryKey: ['bao-top-prediction-markets'] });
            }}
          />

          <div className="space-y-3 pt-1">
            <h3 className="text-sm font-semibold">Outcomes</h3>
            {!oddsAvailable && (
              <p className="text-xs italic text-muted-foreground">
                Live odds are unavailable for this market.
              </p>
            )}
            {market.outcomes.map((outcome) => {
              const color = getOutcomeColor(outcome.label);
              return (
                <div key={outcome.id} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className={cn('truncate max-w-[75%]', color.text)}>{outcome.label}</span>
                    <span className="text-muted-foreground">
                      {oddsAvailable ? formatProbability(outcome.probability) : '—'}
                    </span>
                  </div>
                  {oddsAvailable && (
                    <Progress
                      value={Math.max(0, Math.min(100, (outcome.probability || 0) * 100))}
                      className="h-2"
                      indicatorClassName={color.indicator}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => setShowChart((v) => !v)}
            >
              {showChart ? 'Hide chart' : 'Show chart'}
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => openUrl(baoMarketWebUrl(market.marketId, network))}
            >
              bao.markets
              <ExternalLink className="size-4 ml-2" />
            </Button>
          </div>

          {showChart && (
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold">Market chart</h3>
              <BaoMarketChart market={market} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
