/**
 * THE MARKET END-TIME RULE
 *
 * A prediction market whose close is specified as a calendar day ends at
 * **23:59:59 UTC on that day** — the whole day is included:
 *
 *   "ends 14 December"  -> 2026-12-14T23:59:59Z
 *   "ends 31 December"  -> 2026-12-31T23:59:59Z (the last minute of the year)
 *
 * The wire format stays one exact Unix timestamp (`end` tag / `end_date`), so
 * there is no inclusive-vs-exclusive ambiguity and every client closes the
 * market at the same instant. This module is the single source of truth for
 * converting a picked day into that timestamp and for displaying it back.
 *
 * An explicitly chosen time (e.g. 18:00 UTC) is a different input: it is an
 * exact instant, not "end of day". Day-based closes MUST go through this
 * helper so the rule cannot drift between surfaces.
 */

/** The timezone the day rule is anchored to. Do not make this viewer-local. */
export const MARKET_END_TIME_ZONE = 'UTC';

/** The exact time-of-day a day-based market closes. */
export const MARKET_END_TIME_OF_DAY = '23:59:59';

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse `YYYY-MM-DD` as a real UTC calendar day, or undefined if invalid. */
export function parseMarketEndDay(value: string): Date | undefined {
  const match = DATE_RE.exec(value.trim());
  if (!match) return undefined;
  const [, y, m, d] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return date;
}

/** Unix seconds for the last second of the selected UTC day (inclusive). */
export function marketEndOfDayUtc(value: string): number | undefined {
  const date = parseMarketEndDay(value);
  if (!date) return undefined;
  return Math.floor(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    23,
    59,
    59,
  ) / 1000);
}

/**
 * Normalize a wire end time to Unix seconds. The API sometimes ships
 * milliseconds; the parser used to divide `content.endDate` by 1000
 * unconditionally, turning an already-seconds value into 1970.
 */
export function toMarketEndSeconds(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
}

/** `YYYY-MM-DD` for an end timestamp, in UTC (for a date input's value). */
export function marketEndDateValue(endTimeSec: number): string {
  if (!Number.isFinite(endTimeSec) || endTimeSec <= 0) return '';
  return new Date(endTimeSec * 1000).toISOString().slice(0, 10);
}

/**
 * Default close day for a new market: `days` whole days from now, in UTC.
 * Kept separate from the dialog so tests and other creation surfaces agree.
 */
export function defaultMarketEndDay(days = 30, nowMs = Date.now()): string {
  return new Date(nowMs + days * DAY_MS).toISOString().slice(0, 10);
}

/** Exact close label for cards/details: `Dec 14, 2026, 23:59:59 UTC`. */
export function formatMarketEndUtc(endTimeSec: number): string {
  if (!Number.isFinite(endTimeSec) || endTimeSec <= 0) return 'No end date';
  const formatted = new Date(endTimeSec * 1000).toLocaleString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return `${formatted} UTC`;
}
