import { useEffect } from 'react';
import { IDLE_PRELOAD_ROUTES, MOBILE_IDLE_PRELOAD_ROUTES, preloadRoute } from '@/lib/routePreload';

function internalPath(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement) || anchor.origin !== window.location.origin) return null;
  return anchor.pathname;
}

/** Prefetch lazy pages on intent and during idle time, without blocking paint. */
export function RoutePreloader() {
  useEffect(() => {
    const preloadTarget = (event: Event) => {
      const pathname = internalPath(event.target);
      if (pathname) void preloadRoute(pathname)?.catch(() => undefined);
    };

    document.addEventListener('pointerover', preloadTarget, { passive: true, capture: true });
    document.addEventListener('focusin', preloadTarget, { passive: true, capture: true });
    document.addEventListener('touchstart', preloadTarget, { passive: true, capture: true });

    let cancelled = false;
    let index = 0;
    let delayTimer: ReturnType<typeof setTimeout> | undefined;

    // Mobile browsers pay for every preloaded route in bundle bytes and main
    // thread parse time. Only warm a couple of light, likely-next pages there
    // (and skip on save-data / slow connections) so the feed stays responsive.
    const narrow = typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 767px)').matches;
    const connection = (navigator as unknown as {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    const slowConnection = connection?.saveData === true
      || /(^|-)2g$/.test(connection?.effectiveType ?? '');
    const routes = narrow ? MOBILE_IDLE_PRELOAD_ROUTES : IDLE_PRELOAD_ROUTES;
    const startDelayMs = narrow ? 1_800 : 0;

    const scheduleNext = () => {
      if (cancelled || index >= routes.length) return;
      const run = () => {
        if (cancelled) return;
        const path = routes[index++];
        void preloadRoute(path)?.catch(() => undefined).finally(scheduleNext);
      };
      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(run, { timeout: 3_000 });
      } else {
        globalThis.setTimeout(run, 250);
      }
    };
    if (!slowConnection) {
      delayTimer = globalThis.setTimeout(scheduleNext, startDelayMs);
    }

    return () => {
      cancelled = true;
      if (delayTimer) globalThis.clearTimeout(delayTimer);
      document.removeEventListener('pointerover', preloadTarget, true);
      document.removeEventListener('focusin', preloadTarget, true);
      document.removeEventListener('touchstart', preloadTarget, true);
    };
  }, []);

  return null;
}
