import { Capacitor, registerPlugin } from '@capacitor/core';

/** GitHub Releases base for the Android APK. */
export const ANDROID_RELEASES_PREFIX = 'https://github.com/2140wtf/2140wtf/releases';

/** Latest published Android APK asset on GitHub Releases. */
export const ANDROID_APK_DOWNLOAD_URL = `${ANDROID_RELEASES_PREFIX}/latest/download/app-release.apk`;

/** GitHub Releases page listing the current Android release. */
export const ANDROID_APK_RELEASES_URL = `${ANDROID_RELEASES_PREFIX}/latest`;

interface AppLauncherPlugin {
  openRelease(options: { url: string }): Promise<void>;
}

const AppLauncher = registerPlugin<AppLauncherPlugin>('AppLauncher');

/** True only inside the Android Capacitor shell. */
export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Open a GitHub release / APK URL in the device browser from inside the
 * Android app. The native side only accepts URLs under
 * https://github.com/2140wtf/2140wtf/releases, so this cannot be abused as a
 * general purpose intent launcher.
 */
export async function openAndroidRelease(url: string): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    await AppLauncher.openRelease({ url });
    return true;
  } catch {
    return false;
  }
}
