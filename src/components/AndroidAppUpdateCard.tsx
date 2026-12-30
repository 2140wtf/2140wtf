import { useEffect, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';

import {
  ANDROID_APK_DOWNLOAD_URL,
  ANDROID_APK_RELEASES_URL,
  isNativeAndroid,
  openAndroidRelease,
} from '@/lib/androidAppUpdate';

/**
 * Settings card shown only inside the Android shell. The web/PWA
 * ApkDownloadLink is intentionally hidden in the native app, so without this
 * card an installed APK has no path to a newer release and the user must
 * remember the GitHub URL.
 */
export function AndroidAppUpdateCard() {
  const nativeAndroid = isNativeAndroid();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!nativeAndroid) return;
    let cancelled = false;
    void import('@capacitor/app')
      .then(({ App }) => App.getInfo())
      .then((info) => {
        if (!cancelled && info?.version) setVersion(info.version);
      })
      .catch(() => {
        // Version label is optional; the download buttons still work.
      });
    return () => {
      cancelled = true;
    };
  }, [nativeAndroid]);

  if (!nativeAndroid) return null;

  const openRelease = (url: string) => {
    void openAndroidRelease(url).then((opened) => {
      if (!opened && typeof window !== 'undefined') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    });
  };

  return (
    <div className="px-4 pb-5">
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="rounded-full bg-primary/10 p-2 shrink-0">
            <Download className="size-4 text-primary" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <p className="text-sm font-semibold">Android app</p>
            <p className="text-xs text-muted-foreground">
              {version ? `Installed v${version}. ` : 'Installed on this device. '}
              Download the latest signed APK from GitHub Releases.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2 border-t border-border pt-2.5">
          <button
            type="button"
            onClick={() => openRelease(ANDROID_APK_DOWNLOAD_URL)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-secondary/60"
          >
            <Download className="size-4 shrink-0" />
            Download latest APK
          </button>
          <button
            type="button"
            onClick={() => openRelease(ANDROID_APK_RELEASES_URL)}
            className="inline-flex w-full items-center justify-center gap-1.5 text-xs font-medium text-primary underline-offset-2 hover:underline"
          >
            <ExternalLink className="size-3.5 shrink-0" />
            View release notes
          </button>
        </div>
      </div>
    </div>
  );
}
