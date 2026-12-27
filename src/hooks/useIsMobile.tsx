import { useEffect, useState, useSyncExternalStore } from "react"

/** Matches the `md` breakpoint in tailwind.config.ts (768px). Hardcoded to avoid pulling the entire Tailwind config + plugins into the client bundle. */
const MOBILE_BREAKPOINT = 768;

export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(window.innerWidth < MOBILE_BREAKPOINT);

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    }
    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}

/**
 * True on touch-first devices that lack a hover pointer (phones, tablets), as
 * opposed to a merely narrow desktop window. Use this — not {@link useIsMobile}
 * — to gate touch-only interactions like tap-to-reveal, so a small desktop
 * window keeps its hover behaviour instead of switching to taps.
 */
const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

// One shared matchMedia listener for every touch-aware component (feed cards
// mount several ProfileHoverCards each, so per-instance listeners add up fast).
let touchMql: MediaQueryList | null = null;
const touchSubscribers = new Set<() => void>();

function ensureTouchMql(): MediaQueryList | null {
  if (!touchMql && typeof window !== "undefined" && typeof window.matchMedia === "function") {
    touchMql = window.matchMedia(TOUCH_QUERY);
  }
  return touchMql;
}

function emitTouchChange(): void {
  for (const listener of touchSubscribers) listener();
}

function subscribeTouch(listener: () => void): () => void {
  const mql = ensureTouchMql();
  touchSubscribers.add(listener);
  if (touchSubscribers.size === 1) mql?.addEventListener("change", emitTouchChange);
  return () => {
    touchSubscribers.delete(listener);
    if (touchSubscribers.size === 0) {
      mql?.removeEventListener("change", emitTouchChange);
      touchMql = null;
    }
  };
}

export function useIsTouch(): boolean {
  return useSyncExternalStore(
    subscribeTouch,
    () => ensureTouchMql()?.matches ?? false,
    () => false,
  );
}

/** Subscribe to an arbitrary CSS media query (for viewport-gated rendering). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}
