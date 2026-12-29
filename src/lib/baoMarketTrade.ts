import type { BaoMarket, BaoPoolModel } from '@/lib/baoMarketParser';
import type { BaoNetworkId } from '@/lib/baoNetwork';
import { isClosedMarketState } from '@/lib/baoMarketState';

/** A payment rail the express-trade UI can offer. */
export interface TradeRailOption {
  /** UI id (stable in this component). */
  id: string;
  /** Rail value the bao.markets API expects. */
  apiRail: string;
  label: string;
  hint: string;
  /** API `payment_rails` values that map to this option. */
  aliases: readonly string[];
}

/**
 * UI rail -> API rail. `onchain` is only a label here: the API calls that rail
 * `l1`, and sending `onchain` was silently refused (the wallet rail allowlist
 * has no such value).
 */
export const TRADE_RAILS: readonly TradeRailOption[] = [
  { id: 'lightning', apiRail: 'lightning', label: 'Lightning', hint: 'Instant settlement via HTLC', aliases: ['lightning', 'htlc'] },
  { id: 'cashu', apiRail: 'cashu', label: 'Cashu', hint: 'Instant, private ecash', aliases: ['cashu', 'cashu-htlc'] },
  { id: 'onchain', apiRail: 'l1', label: 'On-Chain', hint: 'On-chain escrow settlement', aliases: ['l1', 'l1-onchain', 'onchain'] },
  { id: 'liquid', apiRail: 'liquid', label: 'Liquid', hint: 'Min 1,000 sats. Covenant settlement', aliases: ['liquid', 'liquid-testnet'] },
] as const;

/**
 * Rails the market can settle on. Pooled markets (SMJ parimutuel and AMM)
 * settle on Liquid only: the API rejects every other rail with
 * RAIL_NOT_SUPPORTED_FOR_POOL_MODEL. Other markets use the rails they
 * advertise, or every supported rail when `payment_rails` was omitted
 * (relay-only definitions).
 */
export function tradeRailsForMarket(paymentRails?: string[], poolModel?: BaoPoolModel): TradeRailOption[] {
  if (poolModel === 'smj' || poolModel === 'amm') {
    const liquid = TRADE_RAILS.find((rail) => rail.id === 'liquid');
    return liquid ? [liquid] : [];
  }
  if (!paymentRails || paymentRails.length === 0) return [...TRADE_RAILS];
  const advertised = new Set(paymentRails.map((rail) => rail.toLowerCase()));
  const matched = TRADE_RAILS.filter((rail) => rail.aliases.some((alias) => advertised.has(alias)));
  return matched.length > 0 ? matched : [];
}

/** First offered rail, used as the initial selection. */
export function defaultTradeRail(rails: readonly TradeRailOption[]): string {
  return rails[0]?.id ?? '';
}

/** API rail value for a UI selection. */
export function apiTradeRail(id: string): string | undefined {
  return TRADE_RAILS.find((rail) => rail.id === id)?.apiRail;
}

type TradeTarget = Pick<BaoMarket, 'poolModel'> &
  Partial<Pick<BaoMarket, 'state' | 'endTime'>>;

/**
 * Why express trade cannot run in this client, or `null` when it can.
 *
 * Public Testnet is non-custodial: a winning order must be bound to an
 * on-chain lane (a confirmed funding txid plus, on Liquid, the covenant
 * deposit address). This client has no funding step, so a one-click trade
 * would only fail. DLC / bilateral markets are not AMM or SMJ pools at all.
 * Settled/ended markets are included here too: the detail dialog is reachable
 * with "Show resolved" on, and it must not offer a trade on a closed market.
 */
export function expressTradeBlock(
  market: TradeTarget,
  network: BaoNetworkId,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string | null {
  const state = (market.state ?? '').trim().toLowerCase();
  if (market.state && isClosedMarketState(market.state)) {
    return 'This market has closed; trading is no longer available. Trade history is on bao.markets.';
  }
  if (market.state && state !== 'active') {
    return `This market is ${state.replace(/[_-]/g, ' ')}; trading is not available. Trade it on bao.markets.`;
  }
  if (market.endTime && market.endTime > 0 && market.endTime < nowSeconds) {
    return 'This market has ended; trading is closed. Trade it on bao.markets.';
  }
  if (market.poolModel === 'dlc' || market.poolModel === 'bilateral') {
    return 'This market settles on-chain (DLC or bilateral), not through an AMM or parimutuel pool. Trade it on bao.markets.';
  }
  if (network === 'testnet') {
    return 'Public Testnet trades are funded on-chain first; this client has no deposit step. Trade it on bao.markets.';
  }
  if (market.poolModel === 'amm') {
    return 'AMM markets require a per-position on-chain escrow deposit, which this client does not support yet. Trade it on bao.markets.';
  }
  return null;
}
