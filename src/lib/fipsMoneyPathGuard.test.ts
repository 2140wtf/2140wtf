import { describe, expect, it } from 'vitest';

import { gateMoneyPathRelay, gateMoneyPathRelays } from './fipsMoneyPathGuard';

const MESH_NAME = 'ws://npub1example.fips:7777';
const MESH_ULA = 'ws://[fd00::1]:7777';
const CLEARNET = 'wss://relay.bao.markets/';
const CLEARNET_2 = 'wss://relay.dreamith.to/';

describe('FIPS money-path guard', () => {
  it('refuses a mesh relay as a money-path endpoint', () => {
    expect(gateMoneyPathRelay(MESH_NAME)).toEqual({ accepted: false, reason: 'mesh_not_allowed' });
    expect(gateMoneyPathRelay(MESH_ULA)).toEqual({ accepted: false, reason: 'mesh_not_allowed' });
  });

  it('accepts a clearnet relay for a money path', () => {
    expect(gateMoneyPathRelay(CLEARNET)).toEqual({ accepted: true });
  });

  it('refuses a mesh-only relay set because the mesh is never the only transport', () => {
    expect(gateMoneyPathRelays([MESH_NAME, MESH_ULA])).toEqual({
      accepted: false,
      reason: 'mesh_only',
    });
  });

  it('accepts a relay set that keeps a clearnet primary alongside a mesh relay', () => {
    expect(gateMoneyPathRelays([CLEARNET, MESH_NAME])).toEqual({ accepted: true });
    expect(gateMoneyPathRelays([MESH_ULA, CLEARNET_2])).toEqual({ accepted: true });
  });

  it('refuses an empty set or an invalid url', () => {
    expect(gateMoneyPathRelays([])).toEqual({ accepted: false, reason: 'no_relay' });
    expect(gateMoneyPathRelay('not a url')).toEqual({ accepted: false, reason: 'invalid_url' });
    expect(gateMoneyPathRelays([CLEARNET, 'ftp://relay.example.com'])).toEqual({
      accepted: false,
      reason: 'invalid_url',
    });
  });

  it('normalises case and a trailing dot for the mesh check', () => {
    expect(gateMoneyPathRelay('ws://relay.FIPS.:7777')).toEqual({
      accepted: false,
      reason: 'mesh_not_allowed',
    });
  });
});
