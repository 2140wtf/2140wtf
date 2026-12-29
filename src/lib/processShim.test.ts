import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('browser process shim', () => {
  const source = readFileSync(resolve(process.cwd(), 'public/process-shim.js'), 'utf8');

  it('exposes the browser/version fields Node-style stream polyfills branch on', () => {
    const fakeGlobal: Record<string, unknown> = {};
    new Function('globalThis', source)(fakeGlobal);
    const shim = fakeGlobal.process as Record<string, unknown>;
    expect(shim.browser).toBe(true);
    expect(shim.version).toBe('');
    expect(shim.env).toEqual({ NODE_DEBUG: '' });
    expect(typeof shim.nextTick).toBe('function');
  });

  it('never replaces a process object the host already provides', () => {
    const existing = { env: { NODE_DEBUG: '' } };
    const fakeGlobal: Record<string, unknown> = { process: existing };
    new Function('globalThis', source)(fakeGlobal);
    expect(fakeGlobal.process).toBe(existing);
  });

  it('runs nextTick callbacks asynchronously with arguments', async () => {
    const fakeGlobal: Record<string, unknown> = {};
    new Function('globalThis', source)(fakeGlobal);
    const shim = fakeGlobal.process as { nextTick: (cb: (...args: unknown[]) => void, ...args: unknown[]) => void };
    let called = false;
    await new Promise<void>((resolvePromise) => {
      shim.nextTick((value: unknown) => {
        called = value === 42;
        resolvePromise();
      }, 42);
    });
    expect(called).toBe(true);
  });
});
