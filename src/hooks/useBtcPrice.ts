import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';

import { useAppContext } from '@/hooks/useAppContext';
import { fetchBtcPrice } from '@/lib/btcPrice';

/** Fiat currencies the marketplace can price and convert (see lib/marketplace). */
export const SUPPORTED_FIAT_CURRENCIES = [
  'usd', 'eur', 'gbp', 'jpy', 'cad', 'aud', 'ars', 'brl', 'mxn',
] as const;

export type SupportedFiatCurrency = (typeof SUPPORTED_FIAT_CURRENCIES)[number];

function normalizeRateCurrency(currency: string): SupportedFiatCurrency {
  const normalized = currency.trim().toLowerCase();
  return (SUPPORTED_FIAT_CURRENCIES as readonly string[]).includes(normalized)
    ? (normalized as SupportedFiatCurrency)
    : 'usd';
}

export interface UseBtcPriceResult {
  /** Current BTC/fiat price, or undefined while loading / on failure. */
  btcPrice: number | undefined;
  /** True while the first fetch is in flight. */
  isLoading: boolean;
  /** True when the latest rate fetch failed; callers should fall back. */
  isError: boolean;
}

/**
 * Shared BTC/fiat price query.
 *
 * Uses the same TanStack Query key as the legacy inline `useQuery` calls
 * (`['btc-price', esploraApis, currency]`) so the result is deduplicated across
 * the app. The underlying fetcher first tries the configured Esplora APIs and
 * then falls back to public exchange APIs (Coinbase, Kraken,
 * Blockchain.info, CoinGecko).
 */
export function useBtcPrice(enabled = true, currency = 'usd'): UseBtcPriceResult {
  const { config } = useAppContext();
  const rateCurrency = normalizeRateCurrency(currency);

  const { data: btcPrice, isLoading, isError } = useQuery({
    queryKey: ['btc-price', config.esploraApis, rateCurrency],
    queryFn: ({ signal }) => fetchBtcPrice(config.esploraApis, signal, rateCurrency),
    // Prices move; refresh every minute and treat values as fresh for 60s.
    refetchInterval: 60_000,
    staleTime: 60_000,
    retry: 1,
    enabled,
  });

  return {
    btcPrice: typeof btcPrice === 'number' && Number.isFinite(btcPrice) && btcPrice > 0 ? btcPrice : undefined,
    isLoading,
    isError,
  };
}

export interface UseBtcPricesResult {
  /** BTC rate keyed by normalized fiat currency. Missing = unavailable. */
  rates: Partial<Record<SupportedFiatCurrency, number>>;
}

/**
 * Fetch BTC rates for several fiat currencies at once (used for cross-currency
 * price sorting). Each currency reuses the deduplicated `useBtcPrice` query
 * key, so a card displaying the same currency does not refetch it.
 */
export function useBtcPrices(currencies: string[]): UseBtcPricesResult {
  const { config } = useAppContext();
  const rateCurrencies = useMemo(
    () =>
      Array.from(
        new Set(
          currencies
            .map((currency) => currency.trim().toLowerCase())
            .filter((currency): currency is SupportedFiatCurrency =>
              (SUPPORTED_FIAT_CURRENCIES as readonly string[]).includes(currency),
            ),
        ),
      ).sort(),
    [currencies],
  );

  const results = useQueries({
    queries: rateCurrencies.map((currency) => ({
      queryKey: ['btc-price', config.esploraApis, currency],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchBtcPrice(config.esploraApis, signal, currency),
      refetchInterval: 60_000,
      staleTime: 60_000,
      retry: 1,
    })),
  });

  const rates: Partial<Record<SupportedFiatCurrency, number>> = {};
  rateCurrencies.forEach((currency, index) => {
    const value = results[index]?.data;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      rates[currency] = value;
    }
  });

  return { rates };
}
