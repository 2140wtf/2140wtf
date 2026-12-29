import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const capacitor = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  getPlatform: vi.fn(() => 'web'),
}));
const openApp = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  Capacitor: capacitor,
  registerPlugin: () => ({ openApp }),
}));

import {
  AMBER_ANDROID_PACKAGE,
  AMBER_INSTALL_URL,
  AMBER_OFFLINE_PACKAGE,
  buildAmberIntentUrl,
  isAndroidDevice,
  launchAmberInBrowser,
  openAmberApp,
} from './amberSigner';

afterEach(() => {
  vi.restoreAllMocks();
  capacitor.isNativePlatform.mockReturnValue(false);
  capacitor.getPlatform.mockReturnValue('web');
  openApp.mockReset();
});

describe('buildAmberIntentUrl', () => {
  it('targets Amber launcher activity and encodes the fallback URL', () => {
    const url = buildAmberIntentUrl('https://2140.wtf/login?x=1');
    expect(url).toContain('intent://#Intent;');
    expect(url).toContain('action=android.intent.action.MAIN');
    expect(url).toContain('category=android.intent.category.LAUNCHER');
    expect(url).toContain(`package=${AMBER_ANDROID_PACKAGE}`);
    expect(url).toContain(`S.browser_fallback_url=${encodeURIComponent('https://2140.wtf/login?x=1')}`);
    // Amber does not register nostrconnect://; the intent must never use it.
    expect(url).not.toContain('nostrconnect');
  });

  it('defaults the fallback to the Amber package page', () => {
    expect(buildAmberIntentUrl()).toContain(encodeURIComponent(AMBER_INSTALL_URL));
  });
});

describe('Android detection', () => {
  const original = navigator.userAgent;
  afterEach(() => {
    Object.defineProperty(navigator, 'userAgent', { value: original, configurable: true });
  });

  it('detects Android phones and rejects iOS/desktop', () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36',
      configurable: true,
    });
    expect(isAndroidDevice()).toBe(true);

    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      configurable: true,
    });
    expect(isAndroidDevice()).toBe(false);
  });
});

describe('launchAmberInBrowser', () => {
  it('does nothing on non-Android browsers', () => {
    const original = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (X11; Linux x86_64)', configurable: true });
    const before = window.location.href;
    expect(launchAmberInBrowser('https://fallback.example')).toBe(false);
    expect(window.location.href).toBe(before);
    Object.defineProperty(navigator, 'userAgent', { value: original, configurable: true });
  });
});

describe('openAmberApp', () => {
  it('returns false on the web without invoking the native plugin', async () => {
    await expect(openAmberApp()).resolves.toBe(false);
    expect(openApp).not.toHaveBeenCalled();
  });

  it('opens the first installed Amber package on Android', async () => {
    capacitor.isNativePlatform.mockReturnValue(true);
    capacitor.getPlatform.mockReturnValue('android');
    openApp.mockResolvedValueOnce({ opened: true });

    await expect(openAmberApp()).resolves.toBe(true);
    expect(openApp).toHaveBeenCalledWith({ packageName: AMBER_ANDROID_PACKAGE });
  });

  it('falls back to the offline Amber package when the main one is missing', async () => {
    capacitor.isNativePlatform.mockReturnValue(true);
    capacitor.getPlatform.mockReturnValue('android');
    openApp
      .mockRejectedValueOnce(new Error('not installed'))
      .mockResolvedValueOnce({ opened: true });

    await expect(openAmberApp()).resolves.toBe(true);
    expect(openApp).toHaveBeenNthCalledWith(1, { packageName: AMBER_ANDROID_PACKAGE });
    expect(openApp).toHaveBeenNthCalledWith(2, { packageName: AMBER_OFFLINE_PACKAGE });
  });

  it('returns false when neither package is installed', async () => {
    capacitor.isNativePlatform.mockReturnValue(true);
    capacitor.getPlatform.mockReturnValue('android');
    openApp.mockResolvedValue({ opened: false });

    await expect(openAmberApp()).resolves.toBe(false);
  });
});

describe('well-known Android App Links', () => {
  it('assetlinks names the real applicationId and release signing certificate', () => {
    const file = path.resolve(process.cwd(), 'public/.well-known/assetlinks.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{
      relation: string[];
      target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] };
    }>;
    expect(parsed[0].relation).toContain('delegate_permission/common.handle_all_urls');
    expect(parsed[0].target.package_name).toBe('app.wtf2140');
    expect(parsed[0].target.sha256_cert_fingerprints).toEqual([
      'A1:42:32:26:8A:54:33:56:E2:23:A4:F9:AE:3B:17:1D:CE:35:1F:DD:3C:AC:FC:71:58:B7:0B:57:09:A3:28:68',
    ]);
  });

  it('apple-app-site-association names the app.wtf2140 bundle id', () => {
    const file = path.resolve(process.cwd(), 'public/.well-known/apple-app-site-association');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { webcredentials: { apps: string[] } };
    expect(parsed.webcredentials.apps).toContain('GZLTTH5DLM.app.wtf2140');
  });
});
