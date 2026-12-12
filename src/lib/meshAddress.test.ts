import { describe, expect, it } from 'vitest';

import {
  isFipsHost,
  isFipsHostname,
  isFipsIpv6Hostname,
  isMeshRelayUrl,
} from './meshAddress';

describe('FIPS mesh addressing', () => {
  it('recognises .fips names, including case and a trailing dot', () => {
    expect(isFipsHostname('npub1abc.fips')).toBe(true);
    expect(isFipsHostname('relay.fips')).toBe(true);
    expect(isFipsHostname('NPUB1ABC.FIPS.')).toBe(true);
  });

  it('does not treat ordinary or lookalike hosts as mesh names', () => {
    expect(isFipsHostname('fips')).toBe(false);
    expect(isFipsHostname('relay.fips.example.com')).toBe(false);
    expect(isFipsHostname('notfips.com')).toBe(false);
    expect(isFipsHostname('relay.example.com')).toBe(false);
  });

  it('recognises FIPS IPv6 ULA literals only', () => {
    expect(isFipsIpv6Hostname('[fd00::1]')).toBe(true);
    expect(isFipsIpv6Hostname('fd12:ab34::1')).toBe(true);
    expect(isFipsIpv6Hostname('[fc00::1]')).toBe(false);
    expect(isFipsIpv6Hostname('[2001:db8::1]')).toBe(false);
  });

  it('combines both forms for host checks', () => {
    expect(isFipsHost('npub1abc.fips')).toBe(true);
    expect(isFipsHost('[fd00::1]')).toBe(true);
    expect(isFipsHost('relay.example.com')).toBe(false);
  });

  it('classifies relay URLs by their host', () => {
    expect(isMeshRelayUrl('ws://npub1abc.fips:7777')).toBe(true);
    expect(isMeshRelayUrl('wss://npub1abc.fips:7777')).toBe(true);
    expect(isMeshRelayUrl('ws://[fd00::1]:7777')).toBe(true);
    expect(isMeshRelayUrl('wss://relay.example.com')).toBe(false);
    expect(isMeshRelayUrl('not a url')).toBe(false);
  });
});
