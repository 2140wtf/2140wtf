import { describe, expect, it, vi } from 'vitest';

import { gateReplayMessage, ReplayForwarder } from './fipsReplayGate';

describe('FIPS relay replay gate', () => {
  it('drops a replayed message id with a typed reason', () => {
    const seen = new Set(['m-1']);
    expect(gateReplayMessage('m-1', seen)).toEqual({ accepted: false, reason: 'replayed' });
    expect(seen.has('m-1')).toBe(true);
  });

  it('a replay is dropped exactly once and never forwarded twice', () => {
    const forward = vi.fn();
    const fwd = new ReplayForwarder(forward);
    expect(fwd.forwardMessage('m-1', { n: 1 })).toEqual({ accepted: true });
    expect(fwd.forwardMessage('m-1', { n: 2 })).toEqual({ accepted: false, reason: 'replayed' });
    expect(fwd.forwardMessage('m-1', { n: 3 })).toEqual({ accepted: false, reason: 'replayed' });
    expect(forward).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledWith({ n: 1 });
  });

  it('a fresh id still relays', () => {
    const forward = vi.fn();
    const fwd = new ReplayForwarder(forward);
    expect(fwd.forwardMessage('m-1', 'first')).toEqual({ accepted: true });
    expect(fwd.forwardMessage('m-2', 'second')).toEqual({ accepted: true });
    expect(forward).toHaveBeenCalledTimes(2);
    expect(forward).toHaveBeenNthCalledWith(1, 'first');
    expect(forward).toHaveBeenNthCalledWith(2, 'second');
  });

  it('refuses an invalid id as invalid_id without forwarding', () => {
    const forward = vi.fn();
    const fwd = new ReplayForwarder(forward);
    for (const bad of ['', null, 42, undefined, 'x'.repeat(257)]) {
      expect(fwd.forwardMessage(bad, 'm')).toEqual({ accepted: false, reason: 'invalid_id' });
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it('the decision is pure over the seen set', () => {
    const seen = new Set(['a']);
    expect(gateReplayMessage('a', seen)).toEqual({ accepted: false, reason: 'replayed' });
    expect(gateReplayMessage('b', seen)).toEqual({ accepted: true });
    expect(seen.size).toBe(1);
  });
});
