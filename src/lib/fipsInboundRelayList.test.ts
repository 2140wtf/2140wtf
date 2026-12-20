import { describe, expect, it } from 'vitest';

import { parseInboundNip65Relays } from './fipsInboundRelayList';

const MESH = 'ws://npub1abc.fips:7777';
const MESH_ULA = 'ws://[fd00::a1b2]:7777';
const PUBLIC = 'wss://relay.example.com';

describe('inbound kind-10002 mesh guard', () => {
  it('parses read/write markers like the relay-list sync', () => {
    expect(
      parseInboundNip65Relays([
        ['r', `${PUBLIC}/`],
        ['r', MESH, 'read'],
      ]),
    ).toEqual({
      ok: true,
      relays: [
        { url: PUBLIC, read: true, write: true },
        { url: MESH, read: true, write: false },
      ],
    });
  });

  it('refuses to adopt a kind-10002 whose write relays are all on the mesh', () => {
    expect(parseInboundNip65Relays([['r', MESH], ['r', MESH_ULA, 'write']])).toEqual({
      ok: false,
      reason: 'mesh_only_write_relays',
    });
  });

  it('accepts a mesh relay alongside a public write relay', () => {
    expect(parseInboundNip65Relays([['r', PUBLIC], ['r', MESH]])).toEqual({
      ok: true,
      relays: [
        { url: PUBLIC, read: true, write: true },
        { url: MESH, read: true, write: true },
      ],
    });
  });

  it('accepts a read-only mesh relay with a public write relay', () => {
    expect(parseInboundNip65Relays([['r', PUBLIC, 'write'], ['r', MESH, 'read']])).toEqual({
      ok: true,
      relays: [
        { url: PUBLIC, read: false, write: true },
        { url: MESH, read: true, write: false },
      ],
    });
  });

  it('filters out disallowed URLs and credentials before deciding', () => {
    const result = parseInboundNip65Relays([
      ['r', PUBLIC],
      ['r', 'ws://relay.example.com'],
      ['r', 'wss://user:pass@relay.example.com'],
    ]);
    expect(result).toEqual({ ok: true, relays: [{ url: PUBLIC, read: true, write: true }] });
  });

  it('keeps an empty or non-relay tag list as an empty success', () => {
    expect(parseInboundNip65Relays([['p', 'abc']])).toEqual({ ok: true, relays: [] });
    expect(parseInboundNip65Relays([])).toEqual({ ok: true, relays: [] });
  });
});
