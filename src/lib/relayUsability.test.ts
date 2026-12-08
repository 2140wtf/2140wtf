import { describe, expect, it } from 'vitest';

import { relayUsableHere, unusableRelaysReason } from './relayUsability';

describe('relay usability with FIPS mesh relays', () => {
  it('needs the Android FIPS toggle on a secure origin', () => {
    expect(
      relayUsableHere('ws://npub1abc.fips:7777', 'https:', { fipsMixedContent: false }),
    ).toBe(false);
    expect(
      relayUsableHere('ws://npub1abc.fips:7777', 'https:', { fipsMixedContent: true }),
    ).toBe(true);
  });

  it('accepts a mesh relay on an insecure origin without the toggle', () => {
    expect(relayUsableHere('ws://npub1abc.fips:7777', 'http:')).toBe(true);
  });

  it('accepts wss:// mesh relays everywhere', () => {
    expect(relayUsableHere('wss://npub1abc.fips', 'https:')).toBe(true);
  });

  it('keeps ordinary cleartext relays blocked on a secure origin', () => {
    expect(relayUsableHere('ws://relay.example.com', 'https:')).toBe(false);
  });

  it('explains the FIPS-specific block instead of a generic relay error', () => {
    const reason = unusableRelaysReason(['ws://npub1abc.fips:7777'], 'https:', {
      fipsMixedContent: false,
    });
    expect(reason).toContain('FIPS');
    expect(reason).toContain('Android');
  });

  it('returns null once a mesh relay is usable', () => {
    expect(
      unusableRelaysReason(['ws://npub1abc.fips:7777'], 'https:', {
        fipsMixedContent: true,
      }),
    ).toBeNull();
  });
});
