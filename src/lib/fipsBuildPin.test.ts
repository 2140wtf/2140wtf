import { describe, expect, it } from 'vitest';

import { gateFipsBuildPin } from './fipsBuildPin';

const PIN = 'bao/fips:ca9fb41dccd3';

describe('FIPS build pin gate', () => {
  it('accepts identical pinned builds on both ends', () => {
    expect(gateFipsBuildPin(PIN, PIN)).toEqual({ accepted: true });
    expect(gateFipsBuildPin(`  ${PIN}  `, PIN)).toEqual({ accepted: true });
  });

  it('refuses mixed builds because the FIPS wire format is not stable', () => {
    expect(gateFipsBuildPin(PIN, 'bao/fips:0f1e2d3c4b5a')).toEqual({
      accepted: false,
      reason: 'mismatched_build',
    });
    expect(gateFipsBuildPin(PIN, 'bao/fips:v0.6.0')).toEqual({
      accepted: false,
      reason: 'mismatched_build',
    });
  });

  it('refuses a missing pin on either end', () => {
    expect(gateFipsBuildPin('', PIN)).toEqual({ accepted: false, reason: 'missing_pin' });
    expect(gateFipsBuildPin(PIN, '   ')).toEqual({ accepted: false, reason: 'missing_pin' });
  });

  it('refuses a floating tag as a deployment pin', () => {
    for (const floating of ['latest', 'bao/fips:latest', 'main', 'bao/fips:nightly']) {
      expect(gateFipsBuildPin(floating, floating)).toEqual({
        accepted: false,
        reason: 'unpinned_build',
      });
    }
  });
});
