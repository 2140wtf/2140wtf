import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';

import {
  canToggleFipsMixedContent,
  isFipsMixedContentEnabled,
} from './fipsMode';
import { relayUsableHere } from './relayUsability';

const STORAGE_KEY = '2140.fips.mixedContent';

function mockPlatform(native: boolean, platform: string) {
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(native);
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform);
}

describe('FIPS Android mixed-content opt-in', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('is off by default and only toggleable on the Android app', () => {
    mockPlatform(false, 'web');
    expect(canToggleFipsMixedContent()).toBe(false);
    expect(isFipsMixedContentEnabled()).toBe(false);

    mockPlatform(true, 'ios');
    expect(canToggleFipsMixedContent()).toBe(false);

    mockPlatform(true, 'android');
    expect(canToggleFipsMixedContent()).toBe(true);
  });

  it('never treats a stored opt-in as enabled outside the Android app', () => {
    localStorage.setItem(STORAGE_KEY, '1');
    mockPlatform(false, 'web');
    expect(isFipsMixedContentEnabled()).toBe(false);
    mockPlatform(true, 'ios');
    expect(isFipsMixedContentEnabled()).toBe(false);
  });

  it('a browser on https:// never reports a mesh relay usable from stored state', () => {
    localStorage.setItem(STORAGE_KEY, '1');
    mockPlatform(false, 'web');
    expect(relayUsableHere('ws://npub1abc.fips:7777', 'https:')).toBe(false);
  });

  it('honours the stored opt-in only on Android', () => {
    mockPlatform(true, 'android');
    expect(isFipsMixedContentEnabled()).toBe(false);
    localStorage.setItem(STORAGE_KEY, '1');
    expect(isFipsMixedContentEnabled()).toBe(true);
    localStorage.setItem(STORAGE_KEY, '0');
    expect(isFipsMixedContentEnabled()).toBe(false);
  });
});
