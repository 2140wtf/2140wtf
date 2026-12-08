import { describe, expect, it } from 'vitest';

import { normalizeRelayUrl, routeParamToRelay } from './platform';

describe('platform relay URL boundaries', () => {
  it('accepts secure relays and local development relays', () => {
    expect(normalizeRelayUrl('wss://relay.example.com/')).toBe('wss://relay.example.com');
    expect(normalizeRelayUrl('ws://localhost:7777/')).toBe('ws://localhost:7777');
  });

  it('normalises FIPS mesh relays to ws:// (the mesh provides the encryption)', () => {
    expect(normalizeRelayUrl('ws://npub1test.fips:7777/')).toBe('ws://npub1test.fips:7777');
    expect(normalizeRelayUrl('npub1test.fips:7777')).toBe('ws://npub1test.fips:7777');
    expect(normalizeRelayUrl('[fd00::1]:7777')).toBe('ws://[fd00::1]:7777');
    // An explicit wss:// mesh relay is kept as written (TLS terminator).
    expect(normalizeRelayUrl('wss://npub1test.fips')).toBe('wss://npub1test.fips');
  });

  it('rejects cleartext remote and credential-bearing relay URLs', () => {
    expect(normalizeRelayUrl('ws://relay.example.com')).toBeUndefined();
    expect(normalizeRelayUrl('wss://user:password@relay.example.com')).toBeUndefined();
  });

  it('fails closed for malformed encoded route parameters', () => {
    expect(routeParamToRelay('%E0%A4%A')).toBeUndefined();
    expect(routeParamToRelay(encodeURIComponent('ws:relay.example.com'))).toBeUndefined();
    expect(routeParamToRelay(encodeURIComponent('wss://relay.example.com/'))).toBe('wss://relay.example.com');
    expect(routeParamToRelay(encodeURIComponent('ws://npub1test.fips:7777'))).toBe('ws://npub1test.fips:7777');
  });
});
