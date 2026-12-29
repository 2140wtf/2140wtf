import { useAppContext } from '@/hooks/useAppContext';
import { shareOrigin } from '@/lib/shareOrigin';

/**
 * Returns the origin to use when building shareable URLs (QR codes,
 * copy-link, remote-login callbacks, etc). Prefers `config.shareOrigin`
 * when set, otherwise uses the native-aware `shareOrigin()` helper.
 *
 * The returned value never has a trailing slash.
 *
 * Why this exists: on Capacitor, `window.location.origin` resolves to
 * `capacitor://localhost` (iOS) or `https://localhost` (Android). The
 * native-aware fallback returns the public deployment origin (e.g.
 * `https://2140.wtf`) so remote-signer callbacks, QR codes, and copy-link
 * actions resolve to the canonical web origin instead of an unreachable
 * WebView-local host.
 */
export function useShareOrigin(): string {
  const { config } = useAppContext();
  const configured = config.shareOrigin?.replace(/\/+$/, '');
  if (configured) return configured;
  return shareOrigin();
}
