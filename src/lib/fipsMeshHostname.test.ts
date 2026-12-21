import { describe, expect, it } from 'vitest';

import {
  isFipsHost,
  isFipsHostname,
  isFipsIpv6Hostname,
  isMeshRelayUrl,
} from './meshAddress';

describe('FIPS mesh hostname validation', () => {
  it('rejects empty labels and double dots in mesh names', () => {
    for (const host of ['.fips', 'a..fips', '..fips', 'relay..fips', 'fips.']) {
      expect(isFipsHostname(host)).toBe(false);
      expect(isFipsHost(host)).toBe(false);
    }
  });

  it('rejects empty-label mesh URLs', () => {
    expect(isMeshRelayUrl('ws://.fips:7777')).toBe(false);
    expect(isMeshRelayUrl('ws://a..fips:7777')).toBe(false);
    expect(isMeshRelayUrl('ws://relay..fips:7777')).toBe(false);
  });

  it('keeps accepting valid mesh names, case, trailing dot, and IPv6 literals', () => {
    expect(isFipsHostname('relay.fips')).toBe(true);
    expect(isFipsHostname('npub1abc.fips.')).toBe(true);
    expect(isFipsHostname('a.b.fips')).toBe(true);
    expect(isFipsHostname('NPUB1ABC.FIPS.')).toBe(true);
    expect(isFipsIpv6Hostname('[fd00::1]')).toBe(true);
    expect(isMeshRelayUrl('ws://npub1abc.fips:7777')).toBe(true);
    expect(isMeshRelayUrl('ws://[fd00::1]:7777')).toBe(true);
  });
});
