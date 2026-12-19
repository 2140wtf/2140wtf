import { describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, type Event } from 'nostr-tools';

import { BridgeForwarder, gateBridgeEvent } from './fipsBridgeGate';

const SK = generateSecretKey();
const sign = (kind: number, content: string, tags: string[][] = []) =>
  finalizeEvent({ kind, created_at: 1700000000, tags, content }, SK);

const SOURCE = 'wss://mesh-relay.example/';
const DEST = 'wss://relay.bao.markets/';

describe('FIPS bridge gate', () => {
  it('forwards a public event verbatim, signature and tags untouched', () => {
    const event = sign(1, 'hello', [['t', 'nostr']]);
    const forward = vi.fn();
    const fwd = new BridgeForwarder(forward);
    expect(fwd.forwardEvent(event, SOURCE, DEST)).toEqual({ accepted: true });
    expect(forward).toHaveBeenCalledTimes(1);
    expect(forward.mock.calls[0][0]).toBe(event);
    expect(forward.mock.calls[0][0].sig).toBe(event.sig);
    expect(forward.mock.calls[0][0].tags).toEqual([['t', 'nostr']]);
  });

  it('refuses a tampered or malformed event as invalid_event and never forwards', () => {
    const event = sign(1, 'hello');
    const tampered = { ...event, content: 'changed' };
    const forward = vi.fn();
    const fwd = new BridgeForwarder(forward);
    expect(fwd.forwardEvent(tampered, SOURCE, DEST)).toEqual({
      accepted: false,
      reason: 'invalid_event',
    });
    expect(fwd.forwardEvent({ ...event, sig: '0'.repeat(128) }, SOURCE, DEST)).toEqual({
      accepted: false,
      reason: 'invalid_event',
    });
    expect(fwd.forwardEvent({} as Event, SOURCE, DEST)).toEqual({
      accepted: false,
      reason: 'invalid_event',
    });
    expect(forward).not.toHaveBeenCalled();
  });

  it('refuses private content kinds and never mirrors them', () => {
    const forward = vi.fn();
    const fwd = new BridgeForwarder(forward);
    for (const kind of [4, 13, 14, 44, 1059]) {
      expect(fwd.forwardEvent(sign(kind, 'private'), SOURCE, DEST)).toEqual({
        accepted: false,
        reason: 'private_content',
      });
    }
    expect(forward).not.toHaveBeenCalled();
  });

  it('refuses to bounce an event back to the relay it came from', () => {
    const event = sign(1, 'hello');
    expect(
      gateBridgeEvent(event, {
        sourceRelay: SOURCE,
        destinationRelay: 'WSS://MESH-RELAY.EXAMPLE',
      }),
    ).toEqual({ accepted: false, reason: 'same_relay' });
  });

  it('skips an event the other side already has (id dedupe)', () => {
    const event = sign(1, 'hello');
    const forward = vi.fn();
    const fwd = new BridgeForwarder(forward);
    expect(fwd.forwardEvent(event, SOURCE, DEST)).toEqual({ accepted: true });
    expect(fwd.forwardEvent(event, SOURCE, DEST)).toEqual({
      accepted: false,
      reason: 'duplicate',
    });
    expect(forward).toHaveBeenCalledTimes(1);
  });

  it('rate-limits republishes and resets after the window', () => {
    let now = 1000;
    const forward = vi.fn();
    const fwd = new BridgeForwarder(forward, {
      max: 2,
      windowMs: 1000,
      now: () => now,
    });
    const a = sign(1, 'a');
    const b = sign(1, 'b');
    const c = sign(1, 'c');
    expect(fwd.forwardEvent(a, SOURCE, DEST)).toEqual({ accepted: true });
    expect(fwd.forwardEvent(b, SOURCE, DEST)).toEqual({ accepted: true });
    expect(fwd.forwardEvent(c, SOURCE, DEST)).toEqual({
      accepted: false,
      reason: 'rate_limited',
    });
    expect(forward).toHaveBeenCalledTimes(2);
    now = 2001;
    expect(fwd.forwardEvent(c, SOURCE, DEST)).toEqual({ accepted: true });
    expect(forward).toHaveBeenCalledTimes(3);
  });
});
