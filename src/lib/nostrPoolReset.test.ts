import type { NPool } from '@nostrify/nostrify';
import { describe, expect, it, vi } from 'vitest';

import { recyclePoolRelays } from './nostrPoolReset';

describe('recyclePoolRelays', () => {
  it('closes every relay and clears the pool map so URLs reopen fresh', async () => {
    const closeA = vi.fn().mockResolvedValue(undefined);
    const closeB = vi.fn().mockResolvedValue(undefined);
    const relays = new Map<string, unknown>([
      ['wss://a.example/', { close: closeA }],
      ['wss://b.example/', { close: closeB }],
    ]);
    const pool = {
      _relays: relays,
      get relays() {
        return relays;
      },
    } as unknown as NPool;

    recyclePoolRelays(pool);

    expect(relays.size).toBe(0);
    expect(closeA).toHaveBeenCalledOnce();
    expect(closeB).toHaveBeenCalledOnce();
  });

  it('does not throw when a relay was never connected', () => {
    const relays = new Map<string, unknown>([
      ['wss://broken.example/', { close: () => { throw new Error('not connected'); } }],
    ]);
    const pool = { _relays: relays, get relays() { return relays; } } as unknown as NPool;
    expect(() => recyclePoolRelays(pool)).not.toThrow();
    expect(relays.size).toBe(0);
  });
});
