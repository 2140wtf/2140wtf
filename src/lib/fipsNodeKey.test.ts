import { describe, expect, it } from 'vitest';
import { nip19 } from 'nostr-tools';

import { gateFipsNodeKey } from './fipsNodeKey';

const USER = 'a'.repeat(64);
const NODE = 'b'.repeat(64);

describe('FIPS node key separation', () => {
  it('refuses the user key as the node key with a typed reason', () => {
    expect(gateFipsNodeKey(USER, USER)).toEqual({ accepted: false, reason: 'reused_user_key' });
  });

  it('refuses an npub that resolves to the same user key', () => {
    expect(gateFipsNodeKey(nip19.npubEncode(USER), USER)).toEqual({
      accepted: false,
      reason: 'reused_user_key',
    });
    expect(gateFipsNodeKey(USER, nip19.npubEncode(USER))).toEqual({
      accepted: false,
      reason: 'reused_user_key',
    });
  });

  it('accepts a distinct node key, in hex or npub, with case/whitespace normalised', () => {
    expect(gateFipsNodeKey(NODE, USER)).toEqual({ accepted: true });
    expect(gateFipsNodeKey(`  ${NODE.toUpperCase()}  `, nip19.npubEncode(USER))).toEqual({
      accepted: true,
    });
    expect(gateFipsNodeKey(nip19.npubEncode(NODE), nip19.npubEncode(USER))).toEqual({
      accepted: true,
    });
  });

  it('accepts when no user key is known yet', () => {
    expect(gateFipsNodeKey(NODE, null)).toEqual({ accepted: true });
    expect(gateFipsNodeKey(NODE, undefined)).toEqual({ accepted: true });
    expect(gateFipsNodeKey(NODE, '')).toEqual({ accepted: true });
  });

  it('refuses an invalid node identity as invalid_key', () => {
    for (const bad of ['', 'not-a-key', 'c'.repeat(63), 'n'.repeat(64)]) {
      expect(gateFipsNodeKey(bad, USER)).toEqual({ accepted: false, reason: 'invalid_key' });
    }
  });

  it('refuses an invalid user identity as invalid_key', () => {
    expect(gateFipsNodeKey(NODE, 'not-a-key')).toEqual({ accepted: false, reason: 'invalid_key' });
  });

  it('refuses secret-shaped material as secret_material and never echoes it', () => {
    const secret = 'nsec1' + 'q'.repeat(58);
    const decision = gateFipsNodeKey(secret, USER);
    expect(decision).toEqual({ accepted: false, reason: 'secret_material' });
    expect(JSON.stringify(decision)).not.toContain(secret);
  });
});
