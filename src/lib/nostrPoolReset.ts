import type { NPool } from '@nostrify/nostrify';

interface ClosableRelay {
  close(): Promise<void>;
}

interface PoolInternals {
  _relays?: Map<string, unknown>;
}

/**
 * Close every open relay on the app pool and drop the instances from the
 * pool's relay map so subsequent calls open fresh connections.
 *
 * `NPool.close()` closes each `NRelay1` and sets its `closedByUser` flag, but
 * leaves the closed instances in `NPool._relays`. After an account change that
 * leaves the pool handing out permanently dead relay objects: every query on
 * a URL that was open while logged out (relay.dreamith.to, relay.snort.social,
 * the user's NIP-65 relays, …) hangs until its timeout.
 *
 * Clearing the map first means the next `pool.relay(url)` / `pool.query()`
 * constructs a new `NRelay1` (fresh socket + fresh NIP-42 authorization) while
 * the old sockets are closed for identity isolation.
 */
export function recyclePoolRelays(pool: NPool): void {
  const internals = pool as unknown as PoolInternals;
  const relays = [...pool.relays.values()] as unknown as ClosableRelay[];
  internals._relays?.clear();
  for (const relay of relays) {
    try {
      void relay.close().catch(() => {});
    } catch {
      // A relay that failed to construct/connect has nothing to close.
    }
  }
}
