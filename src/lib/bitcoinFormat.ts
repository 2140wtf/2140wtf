/**
 * Lightweight BTC/sats amount formatting and parsing helpers.
 *
 * Kept separate from `lib/bitcoin.ts` (which imports the heavy PSBT /
 * @scure/btc-signer stack) so feed, zap, and marketplace UI can format
 * amounts without pulling wallet-signing code into the entry bundle.
 */

/** Convert satoshis to a BTC string with up to 8 decimal places. */
export function satsToBTC(sats: number): string {
  return (sats / 100_000_000).toFixed(8);
}

/**
 * Convert satoshis to a BTC string with trailing zeros stripped.
 * E.g. `formatBTC(100_000_000)` -> `"1"`, `formatBTC(1_234_560)` -> `"0.0123456"`.
 */
export function formatBTC(sats: number): string {
  return satsToBTC(sats).replace(/\.?0+$/, '');
}

/** Format a satoshi amount with locale-aware thousand separators. */
export function formatSats(sats: number): string {
  return sats.toLocaleString();
}

/**
 * Parse a BTC decimal string (e.g. "0.00000001") into an integer number of
 * satoshis without using floating-point multiplication, avoiding rounding
 * errors like `0.00000001 * 1e8 === 0.9999999999999999`. Rejects malformed
 * input, values with more than 8 decimal places, and non-positive amounts.
 * Returns 0 for invalid input.
 */
export function parseBtcAmountToSats(amountRaw: string): number {
  if (!amountRaw || !/^\d+(\.\d{1,8})?$/.test(amountRaw)) return 0;
  const [wholeStr, fracStr = ''] = amountRaw.split('.');
  const whole = Number.parseInt(wholeStr, 10);
  if (!Number.isFinite(whole) || whole < 0) return 0;
  const fracPadded = (fracStr + '00000000').slice(0, 8);
  const frac = Number.parseInt(fracPadded, 10);
  const sats = whole * 100_000_000 + frac;
  return Number.isFinite(sats) && sats > 0 ? sats : 0;
}

/** Convert a BTC amount to satoshis (rounded to nearest integer). */
export function btcToSats(btc: number): number {
  if (!Number.isFinite(btc) || btc <= 0) return 0;
  return parseBtcAmountToSats(btc.toFixed(8));
}

/**
 * USD threshold above which Bitcoin send/zap flows require explicit
 * confirmation (two-tap). Chosen to catch meaningful dollar amounts without
 * nagging on everyday $5–$25 zaps.
 */
export const LARGE_AMOUNT_USD_THRESHOLD = 100;

/**
 * Whether a given satoshi amount crosses the "large amount" threshold at the
 * current BTC/USD price. Returns false when `btcPrice` is unavailable, so the
 * UI does not arm confirmation without a known USD value.
 */
export function isLargeAmount(sats: number, btcPrice: number | undefined): boolean {
  if (!btcPrice || !Number.isFinite(btcPrice) || btcPrice <= 0) return false;
  if (!Number.isFinite(sats) || sats <= 0) return false;
  const usd = (sats / 100_000_000) * btcPrice;
  return usd >= LARGE_AMOUNT_USD_THRESHOLD;
}

/** Convert satoshis to USD given a BTC price. */
export function satsToUSD(sats: number, btcPrice: number): string {
  const btc = sats / 100_000_000;
  return (btc * btcPrice).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
