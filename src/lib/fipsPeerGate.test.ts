import { describe, expect, it, vi } from 'vitest';

import { gateRelayMessage, RelayForwarder } from './fipsPeerGate';

const PEER = 'a'.repeat(64);
const STRANGER = 'b'.repeat(64);

describe('FIPS relay peer gate', () => {
  it('refuses a message from an unpeered identity with a typed reason', () => {
    const decision = gateRelayMessage(STRANGER, [PEER]);
    expect(decision).toEqual({ accepted: false, reason: 'unpeered' });
  });

  it('accepts a message from a peered identity', () => {
    const decision = gateRelayMessage(PEER, [PEER]);
    expect(decision).toEqual({ accepted: true });
  });

  it('refuses an invalid identity as invalid_identity', () => {
    expect(gateRelayMessage('not-a-pubkey', [PEER])).toEqual({
      accepted: false,
      reason: 'invalid_identity',
    });
  });

  it('normalises peers supplied as a Set', () => {
    const peers = new Set([PEER]);
    expect(gateRelayMessage(PEER, peers)).toEqual({ accepted: true });
    expect(gateRelayMessage(STRANGER, peers)).toEqual({ accepted: false, reason: 'unpeered' });
  });

  it('a peered sender relays exactly once', () => {
    const forward = vi.fn();
    const forwarder = new RelayForwarder([PEER], forward);
    const decision = forwarder.forwardMessage(PEER, { hello: 1 });
    expect(decision).toEqual({ accepted: true });
    expect(forward).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledWith({ hello: 1 });
  });

  it('an unpeered sender is refused and nothing is forwarded', () => {
    const forward = vi.fn();
    const forwarder = new RelayForwarder([PEER], forward);
    const decision = forwarder.forwardMessage(STRANGER, { hello: 1 });
    expect(decision).toEqual({ accepted: false, reason: 'unpeered' });
    expect(forward).not.toHaveBeenCalled();
  });

  it('an invalid identity never reaches the transport', () => {
    const forward = vi.fn();
    const forwarder = new RelayForwarder([PEER], forward);
    expect(forwarder.forwardMessage('garbage', { hello: 1 })).toEqual({
      accepted: false,
      reason: 'invalid_identity',
    });
    expect(forward).not.toHaveBeenCalled();
  });
});
