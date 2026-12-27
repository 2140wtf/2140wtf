import { Capacitor } from '@capacitor/core';
import { Download } from 'lucide-react';

import { cn } from '@/lib/utils';

/** Latest published Android APK asset on GitHub Releases. */
export const ANDROID_APK_DOWNLOAD_URL =
  'https://github.com/2140wtf/2140wtf/releases/latest/download/app-release.apk';

/** GitHub Releases page listing the current Android release. */
export const ANDROID_APK_RELEASES_URL =
  'https://github.com/2140wtf/2140wtf/releases/latest';

interface ApkDownloadLinkProps {
  variant?: 'drawer' | 'pill' | 'inline';
  className?: string;
  /** Called when the link is activated (e.g. close the mobile drawer). */
  onAction?: () => void;
  /**
   * Show on non-Android browsers too (useful in Settings / landing where the
   * link is explicitly labeled "Android APK"). Drawer links default to
   * Android-only so iPhone users don't get an unusable download.
   */
  alwaysShow?: boolean;
}

/**
 * Direct download link for the published Android APK on GitHub Releases.
 * Rendered alongside the installable web app (PWA) entry points.
 */
export function ApkDownloadLink({
  variant = 'inline',
  className,
  onAction,
  alwaysShow = false,
}: ApkDownloadLinkProps) {
  if (Capacitor.isNativePlatform()) return null;
  if (!alwaysShow) {
    const isAndroid = typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
    if (!isAndroid) return null;
  }

  return (
    <a
      href={ANDROID_APK_DOWNLOAD_URL}
      target="_blank"
      rel="noreferrer"
      onClick={() => onAction?.()}
      className={cn(
        variant === 'pill'
          ? 'inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-secondary/60 transition-colors'
          : variant === 'drawer'
            ? 'flex items-center gap-4 w-full px-4 py-2.5 text-sm font-normal text-muted-foreground hover:bg-secondary/60 transition-colors'
            : 'inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline underline-offset-2',
        className,
      )}
    >
      <Download className={variant === 'pill' ? 'size-4 shrink-0' : variant === 'drawer' ? 'size-5 shrink-0' : 'size-3.5 shrink-0'} />
      <span>Download Android APK</span>
      {variant !== 'inline' && (
        <span className="ml-auto text-xs text-muted-foreground/70">GitHub</span>
      )}
    </a>
  );
}
