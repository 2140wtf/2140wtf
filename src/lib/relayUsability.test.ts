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

/**
 * FIPS-OPTIN-E2E (2026-12-12): the Android toggle relaxes the WebView's
 * mixed-content policy, so the app's OWN check must still be the gate. These
 * cases prove that turning the flag on accepts a relay only when it is
 * addressed over the mesh (`.fips` host or an fd00::/8 literal) and that a
 * plain internet `ws://` relay stays refused — the toggle must never become a
 * general "cleartext is allowed" switch.
 */
describe('FIPS opt-in accepts the mesh only, never the internet', () => {
  const flagOn = { fipsMixedContent: true } as const;

  it('accepts a .fips relay when the flag is on', () => {
    expect(relayUsableHere('ws://npub1abc.fips:7777', 'https:', flagOn)).toBe(true);
    expect(relayUsableHere('ws://relay.fips.', 'https:', flagOn)).toBe(true);
  });

  it('accepts an fd00::/8 mesh literal when the flag is on', () => {
    expect(relayUsableHere('ws://[fd00::a1b2]:7777', 'https:', flagOn)).toBe(true);
  });

  it('refuses a plain internet relay even with the flag on', () => {
    expect(relayUsableHere('ws://relay.example.com', 'https:', flagOn)).toBe(false);
    expect(relayUsableHere('ws://relay.example.com:7777', 'https:', flagOn)).toBe(false);
    expect(relayUsableHere('ws://203.0.113.7:7777', 'https:', flagOn)).toBe(false);
  });

  it('does not accept a hostname that merely contains "fips"', () => {
    expect(relayUsableHere('ws://fips.example.com', 'https:', flagOn)).toBe(false);
    expect(relayUsableHere('ws://npub1abc.fips.example.com', 'https:', flagOn)).toBe(false);
  });

  it('leaves the TLS path unaffected', () => {
    expect(relayUsableHere('wss://relay.example.com', 'https:', flagOn)).toBe(true);
    expect(relayUsableHere('wss://relay.example.com', 'https:', { fipsMixedContent: false })).toBe(true);
  });

  it('keeps the documented loopback exemption on a secure origin', () => {
    expect(relayUsableHere('ws://127.0.0.1:7777', 'https:', flagOn)).toBe(true);
  });

  it('reports the FIPS reason only when every relay is mesh-addressed', () => {
    const internetOnly = unusableRelaysReason(['ws://relay.example.com'], 'https:', {
      fipsMixedContent: false,
    });
    expect(internetOnly).not.toContain('FIPS');

    const meshPlusInternet = unusableRelaysReason(
      ['ws://npub1abc.fips:7777', 'ws://relay.example.com'],
      'https:',
      flagOn,
    );
    expect(meshPlusInternet).toBeNull();
  });
});
