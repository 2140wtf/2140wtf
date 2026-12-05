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
export async function queryWithReachability<T>(
  run: (signal: AbortSignal) => Promise<T[]>,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<RelayReadResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, controller.signal])
    : controller.signal;

  try {
    const data = await run(signal);
    // If OUR timeout aborted the read, the pool handed back partial/empty
    // results instead of an EOSE — no relay answered in time.
    return { data, relayReachable: !controller.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}
