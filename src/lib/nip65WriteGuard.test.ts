import { describe, expect, it } from 'vitest';

import { checkNip65WriteRelays } from './nip65WriteGuard';

const MESH_NPUB = 'ws://npub1abc.fips:7777';
const MESH_LITERAL = 'ws://[fd00::a1b2]:7777';
const PUBLIC = 'wss://relay.example.com';

describe('NIP-65 write-relay guard for FIPS mesh relays', () => {
  it('refuses a relay list whose only write relay is on the mesh', () => {
    expect(checkNip65WriteRelays([{ url: MESH_NPUB, read: true, write: true }])).toEqual({
      ok: false,
      reason: 'mesh_only_write_relays',
    });
  });

  it('refuses a list whose write relays are all mesh-addressed (fd00 literal too)', () => {
    expect(
      checkNip65WriteRelays([
        { url: MESH_NPUB, read: true, write: true },
        { url: MESH_LITERAL, read: false, write: true },
      ]),
    ).toEqual({ ok: false, reason: 'mesh_only_write_relays' });
  });

  it('allows a mesh write relay alongside a public write relay', () => {
    expect(
      checkNip65WriteRelays([
        { url: PUBLIC, read: true, write: true },
        { url: MESH_NPUB, read: true, write: true },
      ]),
    ).toEqual({ ok: true });
  });

  it('allows a read-only mesh relay even when it is the only mesh entry', () => {
    expect(
      checkNip65WriteRelays([
        { url: PUBLIC, read: false, write: true },
        { url: MESH_NPUB, read: true, write: false },
      ]),
    ).toEqual({ ok: true });
  });

  it('allows a read-only mesh relay with no write relays at all', () => {
    expect(checkNip65WriteRelays([{ url: MESH_NPUB, read: true, write: false }])).toEqual({
      ok: true,
    });
  });

  it('allows an empty list and a read-only list (nothing to write)', () => {
    expect(checkNip65WriteRelays([])).toEqual({ ok: true });
    expect(checkNip65WriteRelays([{ url: PUBLIC, read: true, write: false }])).toEqual({
      ok: true,
    });
  });

  it('does not treat a lookalike host as mesh', () => {
    expect(
      checkNip65WriteRelays([{ url: 'ws://npub1abc.fips.evil.com:7777', read: true, write: true }]),
    ).toEqual({ ok: true });
  });
});
