import { useCallback, useSyncExternalStore } from 'react';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;

/** Current Unix time in seconds, floored. */
function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * Format a past or future calendar date. Includes the year whenever the date
 * falls outside the current year, so an old note never renders an ambiguous
 * "Mar 5".
 */
function formatDate(timestamp: number, now: number): string {
  const date = new Date(timestamp * 1000);
  const currentYear = new Date(now * 1000).getFullYear();
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== currentYear ? { year: 'numeric' } : {}),
  });
}

/**
 * Format a non-negative duration in seconds as a compact label (`45s`, `12m`,
 * `3h`, `5d`, `2w`). Anything a month or longer falls back to a calendar date,
 * because "9w" is less useful than "Mar 5".
 */
function formatDuration(diff: number, now: number, timestamp: number): string {
  if (diff < MINUTE) return `${diff}s`;
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < WEEK) return `${Math.floor(diff / DAY)}d`;
  if (diff < MONTH) return `${Math.floor(diff / WEEK)}w`;
  return formatDate(timestamp, now);
}

/**
 * Returns a human-readable relative time string for a past timestamp.
 *
 * Future timestamps (clock skew, a scheduled event) are guarded instead of
 * rendering a negative duration — they read as `in 2h`.
 *
 * @param timestamp Unix time in seconds.
 * @param now Override for "now" (Unix seconds); defaults to the current time.
 */
export function timeAgo(timestamp: number, now = nowSeconds()): string {
  const diff = now - timestamp;
  if (diff < 0) return `in ${timeUntil(timestamp, now)}`;
  return formatDuration(diff, now, timestamp);
}

/**
 * Returns a human-readable duration until a future timestamp (`45s`, `12m`,
 * `3h`, `5d`). For a timestamp that is now or already past, returns `now`.
 *
 * Use this for ETAs and expiry labels; `timeAgo` is for content that has
 * already happened and would read backwards on a future value.
 *
 * @param timestamp Unix time in seconds.
 * @param now Override for "now" (Unix seconds); defaults to the current time.
 */
export function timeUntil(timestamp: number, now = nowSeconds()): string {
  const diff = Math.floor(timestamp - now);
  if (diff <= 0) return 'now';
  return formatDuration(diff, now, timestamp);
}

// ─── Shared 30s ticker ───────────────────────────────────────────────────────
//
// Feed timestamps are relative ("3m", "2h"), so they need to re-render as time
// passes. A single module-level interval feeds every subscriber instead of one
// interval per NoteCard. The snapshot is cached so `useSyncExternalStore`
// remains stable between ticks (required to avoid render loops), and the
// interval only starts in the browser — no window access during SSR render.

let cachedNow = nowSeconds();
let timer: ReturnType<typeof setInterval> | null = null;
const subscribers = new Set<() => void>();

function startTimer(intervalMs: number): void {
  if (timer !== null || typeof setInterval === 'undefined') return;
  timer = setInterval(() => {
    cachedNow = nowSeconds();
    for (const listener of subscribers) listener();
  }, intervalMs);
}

function subscribeNow(listener: () => void, intervalMs: number): () => void {
  subscribers.add(listener);
  startTimer(intervalMs);
  return () => {
    subscribers.delete(listener);
    if (subscribers.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/**
 * Current Unix time in seconds, refreshed every `intervalMs` (default 30s).
 * Returns a stable snapshot between ticks so it is safe in `useSyncExternalStore`
 * and cheap enough for long feed lists.
 */
export function useNow(intervalMs = 30_000): number {
  const subscribe = useCallback(
    (listener: () => void) => subscribeNow(listener, intervalMs),
    [intervalMs],
  );
  return useSyncExternalStore(subscribe, () => cachedNow, () => cachedNow);
}
