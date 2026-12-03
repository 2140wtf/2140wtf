/**
 * Regression guard for the BAO relay-default audit.
 *
 * BAO-specific defaults must use the canonical `relay.bao.markets` host. The
 * dotted `bao.network` names are aliases that have lapsed before.
 */
import { describe, expect, it } from 'vitest';

import { BAO_RELAY_URL } from './actions/bao/lib/bao-trade-parser';
import { BAO_SYNC_RELAYS } from './actions/bao/lib/bao-position-sync';
import { BATTLE_ATTESTATION_RELAY } from './battle/lib/battleMessages';

const CANONICAL = 'wss://relay.bao.markets';

describe('BAO relay defaults in pets', () => {
  it('publishes trade/order events to the canonical host', () => {
    expect(BAO_RELAY_URL).toBe(CANONICAL);
  });

  it('reads position sync from the canonical host and keeps third-party relays', () => {
    expect(BAO_SYNC_RELAYS[0]).toBe(CANONICAL);
    expect(BAO_SYNC_RELAYS).toContain('wss://nos.lol');
  });

  it('uses the canonical host for battle attestations', () => {
    expect(BATTLE_ATTESTATION_RELAY).toBe(`${CANONICAL}/`);
  });
});
