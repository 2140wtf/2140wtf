import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Amber (the Android NIP-46 signer) only registers the `nostrsigner:` URL
 * scheme for browser links — it has no `nostrconnect://` intent filter. A
 * `nostrconnect://` link therefore silently does nothing in Chrome/WebView.
 *
 * The reliable flow is:
 *   1. copy the `nostrconnect://...` pairing URI to the clipboard,
 *   2. bring Amber to the foreground,
 *   3. the user taps Amber's Connect (⚡) → paste → approve,
 *   4. the app's waiting NIP-46 subscription finishes the login.
 *
 * In the Capacitor APK we launch Amber's launcher activity through the
 * `AppLauncher` native plugin (package-manager pinned, no arbitrary intents).
 * In a mobile browser we use an Android `intent://` URL targeting the same
 * package/launcher activity, with a browser fallback URL.
 */

export const AMBER_ANDROID_PACKAGE = 'com.greenart7c3.nostrsigner';
/** F-Droid package page (also works as the browser fallback). */
export const AMBER_INSTALL_URL = 'https://f-droid.org/packages/com.greenart7c3.nostrsigner/';
export const AMBER_OFFLINE_PACKAGE = 'com.greenart7c3.nostrsigner.offline';

interface AppLauncherPlugin {
  openApp(options: { packageName: string }): Promise<{ opened: boolean }>;
}

const AppLauncher = registerPlugin<AppLauncherPlugin>('AppLauncher');

/** True when running on an Android device/browser. */
export function isAndroidDevice(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

/**
 * Build an Android `intent://` URL that opens Amber's launcher activity.
 *
 * The manifest's launcher is a MAIN/LAUNCHER activity-alias, so matching on
 * package + action + category avoids depending on its internal class name.
 * If Amber is not installed Chrome follows `browser_fallback_url`.
 */
export function buildAmberIntentUrl(fallbackUrl: string = AMBER_INSTALL_URL): string {
  return (
    'intent://#Intent;action=android.intent.action.MAIN;' +
    'category=android.intent.category.LAUNCHER;' +
    `package=${AMBER_ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`
  );
}

/**
 * Open Amber through the Android `intent://` scheme in a browser. Returns
 * false on non-Android devices where the scheme has no handler.
 */
export function launchAmberInBrowser(fallbackUrl: string = AMBER_INSTALL_URL): boolean {
  if (!isAndroidDevice() || typeof window === 'undefined') return false;
  window.location.href = buildAmberIntentUrl(fallbackUrl);
  return true;
}

/**
 * Open Amber inside the Capacitor Android app via the native AppLauncher
 * plugin. Resolves false on the web or when Amber is not installed.
 */
export async function openAmberApp(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return false;
  for (const packageName of [AMBER_ANDROID_PACKAGE, AMBER_OFFLINE_PACKAGE]) {
    try {
      const result = await AppLauncher.openApp({ packageName });
      if (result?.opened) return true;
    } catch {
      // Plugin unavailable or package not installed; try the next package.
    }
  }
  return false;
}
