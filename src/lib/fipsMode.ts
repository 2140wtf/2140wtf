import { Capacitor, registerPlugin } from "@capacitor/core";

/**
 * FIPS relay support in the Android app.
 *
 * A relay on the FIPS mesh is addressed as `ws://<npub>.fips:<port>`: the mesh
 * provides Noise IK/XK encryption and peer authentication, so the relay has no
 * TLS. The Android WebView is served from `https://localhost`, so Chromium
 * blocks that socket as mixed content and Android's cleartext policy blocks it
 * as plain `ws://`.
 *
 * The APK cannot change the browser's policy, but its own WebView can be told
 * to allow mixed content at runtime. This module keeps that opt-in (`FIPS
 * mode`) and applies it through a small native plugin. It is deliberately a
 * user choice: while enabled, the whole WebView may open `ws://` sockets.
 */

const STORAGE_KEY = "2140.fips.mixedContent";

interface FipsWebViewPlugin {
  setAllowMixedContent(options: { allow: boolean }): Promise<{ allow: boolean }>;
}

const FipsWebView = registerPlugin<FipsWebViewPlugin>("FipsWebView");

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * True when the user has enabled cleartext mesh relays in the Android app.
 * Stored state alone is not enough: a browser on https:// cannot open a
 * cleartext ws:// socket, so only the Android WebView can ever be opted in.
 */
export function isFipsMixedContentEnabled(): boolean {
  if (!canToggleFipsMixedContent()) return false;
  try {
    return storage()?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Only the Android WebView can relax mixed-content blocking at runtime. */
export function canToggleFipsMixedContent(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

/**
 * Persist the setting and apply it to the Android WebView. Throws when the
 * native call fails so the settings UI can report it (the stored value stays
 * in place and is retried on the next launch).
 */
export async function setFipsMixedContentEnabled(enabled: boolean): Promise<void> {
  try {
    storage()?.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Storage unavailable; the native setting still applies this session.
  }
  if (!canToggleFipsMixedContent()) return;
  await FipsWebView.setAllowMixedContent({ allow: enabled });
}

/** Re-apply the persisted setting on boot (no-op outside the Android app). */
export async function applyFipsMixedContent(): Promise<void> {
  if (!canToggleFipsMixedContent() || !isFipsMixedContentEnabled()) return;
  try {
    await FipsWebView.setAllowMixedContent({ allow: true });
  } catch {
    // Ignore: mesh relays simply stay blocked until the user re-toggles.
  }
}
