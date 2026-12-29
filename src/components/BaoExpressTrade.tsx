import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Loader2, Zap } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useToast } from '@/hooks/useToast';
import { useBaoMarketIdentity } from '@/hooks/useBaoMarketIdentity';
import { BaoApiError, placeBaoTrade } from '@/lib/baoFundraising';
import { ErrorCodes } from '@/lib/errorCodes';
import { cn } from '@/lib/utils';
import { baoMarketWebUrl, getBaoNetwork } from '@/lib/baoNetwork';
import { openUrl } from '@/lib/downloadFile';
import {
  apiTradeRail,
  defaultTradeRail,
  expressTradeBlock,
  tradeRailsForMarket,
} from '@/lib/baoMarketTrade';
import type { BaoMarket } from '@/lib/baoMarketParser';
import { resolveInitialOutcomeIndex } from '@/lib/baoOutcomeSelection';

const AMOUNT_PRESETS = [1_000, 2_140, 5_000, 10_000, 21_400, 100_000];

function formatSats(n: number): string {
  return n.toLocaleString();
}

interface BaoExpressTradeProps {
  market: BaoMarket;
  /**
   * Outcome to preselect, by display label or outcome id.
   * `undefined` = no preference (first outcome); `null` = an unresolvable
   * side, which must stay unselected rather than defaulting to the wrong one.
   */
  initialOutcomeLabel?: string | null;
  /** Called after a trade is placed successfully (e.g. to refresh odds). */
  onTraded?: () => void;
}

/**
 * Express Trade module — the fast path for ₿AO markets: pick a side, an
 * amount (with presets), a rail, done. Orders go straight to the bao.markets
 * API with the user's signer (NIP-98), so no separate bao.markets login is
 * needed. Demo deployment: orders settle in free signet sats.
 */
export function BaoExpressTrade({ market, initialOutcomeLabel, onTraded }: BaoExpressTradeProps) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const network = getBaoNetwork();
  const rails = useMemo(
    () => tradeRailsForMarket(market.paymentRails, market.poolModel),
    [market.paymentRails, market.poolModel],
  );
  const binary = market.outcomes.length === 2;
  const [outcomeIdx, setOutcomeIdx] = useState<number | null>(() =>
    resolveInitialOutcomeIndex(market.outcomes, initialOutcomeLabel),
  );
  const [amount, setAmount] = useState('2140');
  const [rail, setRail] = useState<string>(() =>
    defaultTradeRail(tradeRailsForMarket(market.paymentRails, market.poolModel)),
  );
  const activeRail = rails.some((option) => option.id === rail) ? rail : defaultTradeRail(rails);

  const outcome = outcomeIdx === null ? undefined : market.outcomes[outcomeIdx];
  const amountSats = useMemo(() => parseInt(amount, 10) || 0, [amount]);
  const blocked = expressTradeBlock(market, network);

  const marketIdentity = useBaoMarketIdentity(market.marketId);

  const trade = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('Log in to trade.');
      if (blocked) throw new Error(blocked);
      if (!outcome) throw new Error('Pick an outcome.');
      if (amountSats < 1) throw new Error('Enter an amount in sats.');
      const apiRail = apiTradeRail(activeRail);
      if (!apiRail) throw new Error('No payment rail is available for this market.');
      return placeBaoTrade(user.signer, {
        marketId: market.marketId,
        outcomeId: outcome.id,
        outcomeLabel: outcome.label,
        amountSats,
        rail: apiRail,
        poolModel: market.poolModel,
        ...(marketIdentity.available
          ? { traderPubkey: marketIdentity.pubkey, traderPubkeyProof: marketIdentity.proof }
          : {}),
      });
    },
    onSuccess: (result) => {
      toast({
        title: 'Trade placed',
        description: `${formatSats(amountSats)} sats on ${outcome?.label ?? 'the selected outcome'} (${result.via === 'smj' ? 'shared pool' : 'market maker'}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ['bao-wallet-balances'] });
      void queryClient.invalidateQueries({ queryKey: ['bao-positions'] });
      onTraded?.();
    },
    onError: (e) => {
      const msg = e instanceof Error ? e.message.trim().replace(/\s+/g, ' ') : String(e);
      const apiCode = e instanceof BaoApiError ? e.code : undefined;
      const unavailable =
        apiCode === 'AMM_VALUE_MUTATIONS_DISABLED' ||
        /AMM orders and liquidity mutations are disabled|durable rail-specific collateral sagas/i.test(msg);
      const insufficient =
        apiCode === 'PAYMENT_REQUIRED' ||
        apiCode === 'INSUFFICIENT_BALANCE' ||
        /insufficient|balance/i.test(msg);
      const detail = msg.length > 160 ? `${msg.slice(0, 157)}…` : msg;
      const detailSentence = detail ? (/[.!?]$/.test(detail) ? detail : `${detail}.`) : '';
      toast({
        title: 'Trade failed',
        description: unavailable
          ? `Trading is temporarily unavailable while payments and payouts are being made safe. No trade was placed and no sats were taken. Try again later. (${ErrorCodes.MARKET_TRADE_NOT_READY})`
          : insufficient
            ? `You do not have enough ₿AO demo sats on the selected rail for this trade. Claim or deposit sats, then try again. (${ErrorCodes.MARKET_INSUFFICIENT_BALANCE})`
            : `This trade could not be completed right now${detailSentence ? `: ${detailSentence}` : '.'} Check your balance and positions before trying again. (${ErrorCodes.MARKET_TRADE_FAILED})`,
        variant: 'destructive',
      });
    },
  });

  if (blocked) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Express Trade</p>
        <div className="flex items-start gap-2 rounded-md border border-amber-500/60 bg-card px-3 py-2 text-foreground">
          <AlertTriangle className="size-3.5 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
          <p className="text-[11px] leading-relaxed text-foreground">{blocked}</p>
        </div>
        <Button
          className="w-full gap-2"
          variant="outline"
          onClick={() => openUrl(baoMarketWebUrl(market.marketId, network))}
        >
          Trade on bao.markets
          <ExternalLink className="size-4" />
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Express Trade</p>
        {outcome ? (
          <Badge variant="outline" className={cn('text-xs', outcome.label.toLowerCase() === 'no' && 'border-destructive/50 text-destructive')}>
            Trading on: {outcome.label}
          </Badge>
        ) : (
          <span className="text-[11px] text-muted-foreground">Pick an outcome</span>
        )}
      </div>

      {/* Outcome picker */}
      {binary ? (
        <div className="grid grid-cols-2 gap-2">
          {market.outcomes.map((o, i) => (
            <Button
              key={o.id}
              type="button"
              variant={i === outcomeIdx ? 'default' : 'outline'}
              className="w-full"
              onClick={() => setOutcomeIdx(i)}
            >
              {o.label}
            </Button>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {market.outcomes.map((o, i) => (
            <Button
              key={o.id}
              type="button"
              size="sm"
              variant={i === outcomeIdx ? 'default' : 'outline'}
              onClick={() => setOutcomeIdx(i)}
            >
              {o.label}
            </Button>
          ))}
        </div>
      )}

      {/* Amount + presets */}
      <div className="space-y-2">
        <label className="text-xs font-medium text-muted-foreground uppercase tracking-wide" htmlFor="trade-amount">
          Amount (sats)
        </label>
        <Input
          id="trade-amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
          inputMode="numeric"
          className="text-lg font-semibold"
        />
        <div className="flex flex-wrap gap-1.5">
          {AMOUNT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setAmount(String(preset))}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs tabular-nums transition-colors',
                amountSats === preset
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border text-muted-foreground hover:border-primary/50',
              )}
            >
              {formatSats(preset)}
            </button>
          ))}
        </div>
      </div>

      {/* Demo notice */}
      <div className="flex items-start gap-2 rounded-md border border-amber-500/60 bg-card px-3 py-2 text-foreground">
        <AlertTriangle className="size-3.5 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
        <p className="text-[11px] leading-relaxed text-foreground">
          {network === 'testnet'
            ? 'Public Testnet — testnet sats, not real Bitcoin.'
            : 'Demo Mode — using ₿AO Signet sats, not real Bitcoin.'}
        </p>
      </div>

      {/* Rails */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Pay with</p>
        {rails.length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {rails.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRail(r.id)}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  activeRail === r.id
                    ? 'border-primary bg-primary/10'
                    : 'border-border hover:border-primary/50',
                )}
              >
                <p className="text-sm font-medium">{r.label}</p>
                <p className="text-[10px] text-muted-foreground leading-tight mt-0.5">{r.hint}</p>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            This market does not advertise a payment rail this client can use.
          </p>
        )}
      </div>

      <Button
        className="w-full h-11 text-base gap-2"
        disabled={trade.isPending || !user || amountSats < 1 || !outcome || rails.length === 0}
        onClick={() => trade.mutate()}
      >
        {trade.isPending ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Zap className="size-4" />
        )}
        {user ? 'Place Trade' : 'Log in to trade'}
      </Button>
    </div>
  );
}
