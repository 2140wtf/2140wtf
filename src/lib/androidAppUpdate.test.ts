import { afterEach, describe, expect, it, vi } from 'vitest';

const capacitor = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  getPlatform: vi.fn(() => 'web'),
}));
const openRelease = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  Capacitor: capacitor,
  registerPlugin: () => ({ openRelease }),
}));

import {
  ANDROID_APK_DOWNLOAD_URL,
  ANDROID_APK_RELEASES_URL,
  isNativeAndroid,
  openAndroidRelease,
} from './androidAppUpdate';

afterEach(() => {
  vi.restoreAllMocks();
  capacitor.isNativePlatform.mockReturnValue(false);
  capacitor.getPlatform.mockReturnValue('web');
  openRelease.mockReset();
});

describe('Android app update links', () => {
  it('points at the latest GitHub release asset', () => {
    expect(ANDROID_APK_DOWNLOAD_URL).toBe(
      'https://github.com/2140wtf/2140wtf/releases/latest/download/app-release.apk',
    );
    expect(ANDROID_APK_RELEASES_URL).toBe('https://github.com/2140wtf/2140wtf/releases/latest');
  });

  it('is native-only and refuses web / iOS', async () => {
    expect(isNativeAndroid()).toBe(false);
    await expect(openAndroidRelease(ANDROID_APK_DOWNLOAD_URL)).resolves.toBe(false);
    expect(openRelease).not.toHaveBeenCalled();

    capacitor.isNativePlatform.mockReturnValue(true);
    capacitor.getPlatform.mockReturnValue('ios');
    expect(isNativeAndroid()).toBe(false);
    await expect(openAndroidRelease(ANDROID_APK_DOWNLOAD_URL)).resolves.toBe(false);
    expect(openRelease).not.toHaveBeenCalled();
  });

  it('opens the release URL through the native AppLauncher on Android', async () => {
    capacitor.isNativePlatform.mockReturnValue(true);
    capacitor.getPlatform.mockReturnValue('android');
    openRelease.mockResolvedValueOnce(undefined);

    await expect(openAndroidRelease(ANDROID_APK_DOWNLOAD_URL)).resolves.toBe(true);
    expect(openRelease).toHaveBeenCalledWith({ url: ANDROID_APK_DOWNLOAD_URL });
  });

  it('reports failure when the native plugin rejects', async () => {
    capacitor.isNativePlatform.mockReturnValue(true);
    capacitor.getPlatform.mockReturnValue('android');
    openRelease.mockRejectedValueOnce(new Error('No browser'));

    await expect(openAndroidRelease(ANDROID_APK_DOWNLOAD_URL)).resolves.toBe(false);
  });
});
