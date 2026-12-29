/**
 * Relay read helpers that preserve "did any relay answer?".
 *
 * `NPool.query()` deliberately swallows per-relay failures and resolves with
 * whatever arrived before the abort signal fires. That is the right shape for
 * progressive rendering, but it makes an unreachable relay set (or a timeout)
 * indistinguishable from a genuinely empty result. Callers that render an
 * empty state must be able to tell those apart, so this wrapper reports
 * whether the read completed before our own timeout aborted it.
 */

import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { APP_SEARCH_RELAYS } from '@/lib/appRelays';

export interface RelayReadResult<T> {
  /** Events/results returned by the read (possibly partial on timeout). */
  data: T[];
  /**
   * True when the read completed before the per-read timeout fired — i.e. at
   * least one relay reached EOSE (or the pool resolved for another reason).
   * False means no relay answered within the deadline.
   */
  relayReachable: boolean;
}

/**
 * Run a relay read with a deadline and report whether it answered in time.
 *
 * `run` must honour the supplied signal (all `nostr.query`/`nostr.group`
 * callers do). It may resolve with partial results when the signal aborts —
 * exactly what `NPool.query()` does — in which case `relayReachable` is false.
 */
function abortReason(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

export async function queryWithReachability<T>(
  run: (signal: AbortSignal) => Promise<T[]>,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<RelayReadResult<T>> {
  if (parentSignal?.aborted) throw abortReason(parentSignal);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, controller.signal])
    : controller.signal;

  try {
    const data = await run(signal);
    // If the *caller* aborted (query cancelled / component unmounted), throw so
    // react-query discards this attempt instead of caching an empty result.
    if (parentSignal?.aborted) throw abortReason(parentSignal);
    // If OUR timeout aborted the read, the pool handed back partial/empty
    // results instead of an EOSE — no relay answered in time.
    return { data, relayReachable: !controller.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

/** Minimal relay access needed by {@link querySearchRelays}. */
export interface SearchRelaySource {
  relay(url: string): {
    query(filters: NostrFilter[], opts?: { signal?: AbortSignal }): Promise<NostrEvent[]>;
  };
}

/**
 * Run a NIP-50 search against each search relay directly instead of through
 * NPool's grouped query.
 *
 * The app pool's `eoseTimeout` is 300ms: in a grouped search the first relay
 * to EOSE ends the read, so a fast relay that ignores `search` (e.g. returns
 * its latest four tracks) can hide the slower search relay's real results.
 * Per-relay reads wait for each relay's own EOSE, then merge in relay order
 * with event-id dedupe so the primary search relay's ordering wins.
 */
export async function querySearchRelays(
  nostr: SearchRelaySource,
  filters: NostrFilter[],
  parentSignal: AbortSignal | undefined,
  timeoutMs = 10_000,
): Promise<RelayReadResult<NostrEvent>> {
  const reads = await Promise.all(
    APP_SEARCH_RELAYS.map(async (url) => {
      try {
        return await queryWithReachability(
          (readSignal) => nostr.relay(url).query(filters, { signal: readSignal }),
          parentSignal,
          timeoutMs,
        );
      } catch {
        // Cancellation must reject the query, not look like an empty but
        // successful read that react-query then caches for its staleTime.
        if (parentSignal?.aborted) throw abortReason(parentSignal);
        return { data: [] as NostrEvent[], relayReachable: false };
      }
    }),
  );

  const seen = new Set<string>();
  const data: NostrEvent[] = [];
  for (const read of reads) {
    for (const event of read.data) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      data.push(event);
    }
  }

  return { data, relayReachable: reads.some((read) => read.relayReachable) };
}
