/**
 * Check if we're running in localhost development mode.
 *
 * A stricter check than `import.meta.env.DEV` because build environments may
 * still set DEV in odd deployment shapes; dev tools must only appear on
 * localhost. Kept in its own module so runtime code importing it doesn't pull
 * the rest of the pets/dev barrel into the entry graph.
 */
export function isLocalhostDev(): boolean {
  if (!import.meta.env.DEV) return false;
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';
  }
  return false;
}
