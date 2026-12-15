import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_RELAY_MESSAGE_MAX_BYTES,
  gateSizeMessage,
  SizeForwarder,
} from './fipsSizeGate';

describe('FIPS relay size gate', () => {
  it('refuses an oversized message with a typed reason', () => {
    expect(gateSizeMessage(DEFAULT_RELAY_MESSAGE_MAX_BYTES + 1)).toEqual({
      accepted: false,
      reason: 'oversized',
    });
  });

  it('accepts a message exactly at the bound', () => {
    expect(gateSizeMessage(DEFAULT_RELAY_MESSAGE_MAX_BYTES)).toEqual({ accepted: true });
  });

  it('accepts a small message', () => {
    expect(gateSizeMessage(0)).toEqual({ accepted: true });
    expect(gateSizeMessage(1024)).toEqual({ accepted: true });
  });

  it('refuses an oversized message and never forwards it', () => {
    const forward = vi.fn();
    const fwd = new SizeForwarder(DEFAULT_RELAY_MESSAGE_MAX_BYTES, forward);
    const decision = fwd.forwardMessage(DEFAULT_RELAY_MESSAGE_MAX_BYTES + 1, { n: 1 });
    expect(decision).toEqual({ accepted: false, reason: 'oversized' });
    expect(forward).not.toHaveBeenCalled();
  });

  it('a message within the bound still relays', () => {
    const forward = vi.fn();
    const fwd = new SizeForwarder(DEFAULT_RELAY_MESSAGE_MAX_BYTES, forward);
    expect(fwd.forwardMessage(1024, { n: 1 })).toEqual({ accepted: true });
    expect(forward).toHaveBeenCalledWith({ n: 1 });
  });

  it('a custom bound is honoured', () => {
    expect(gateSizeMessage(100, 50)).toEqual({ accepted: false, reason: 'oversized' });
    expect(gateSizeMessage(50, 50)).toEqual({ accepted: true });
  });

  it('refuses an invalid size as invalid_size without forwarding', () => {
    const forward = vi.fn();
    const fwd = new SizeForwarder(100, forward);
    for (const bad of [-1, 1.5, NaN, Infinity, 'x', null, undefined]) {
      expect(fwd.forwardMessage(bad as number, 'm')).toEqual({
        accepted: false,
        reason: 'invalid_size',
      });
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it('refuses an invalid bound', () => {
    expect(gateSizeMessage(10, 0)).toEqual({ accepted: false, reason: 'invalid_size' });
    expect(gateSizeMessage(10, -1)).toEqual({ accepted: false, reason: 'invalid_size' });
    expect(gateSizeMessage(10, 1.5)).toEqual({ accepted: false, reason: 'invalid_size' });
  });
});
