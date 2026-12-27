/**
 * Lightweight Cashu mint URL normalization (no cashu-ts dependency).
 */

export function normalizeMintUrl(url: string): string | null {
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Strip default ports so equivalent URLs share storage keys.
    if (parsed.protocol === 'https:' && parsed.port === '443') parsed.port = '';
    if (parsed.protocol === 'http:' && parsed.port === '80') parsed.port = '';
    // Strip trailing slashes from pathname only (URL serialization re-adds a
    // root slash, so remove it from the final string).
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    // Only lowercase the origin (scheme + host + port), not path or query
    parsed.host = parsed.host.toLowerCase();
    return parsed.toString().replace(/\/$/, '');
  } catch {
    // Fallback for invalid URLs — only lowercase host-like portion before first /
    const withoutTrailing = trimmed.replace(/\/+$/, '');
    const schemeHostMatch = withoutTrailing.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]+)(.*)$/);
    if (schemeHostMatch) {
      const scheme = schemeHostMatch[1].split('://')[0].toLowerCase();
      if (scheme !== 'http' && scheme !== 'https') return null;
      let hostPort = schemeHostMatch[1].toLowerCase();
      // Strip default ports in fallback path as well.
      hostPort = hostPort.replace(/:443(?=\/|$)/, '').replace(/:80(?=\/|$)/, '');
      return hostPort + schemeHostMatch[2];
    }
    return null;
  }
}

export function safeNormalizeMintUrl(url: string): string {
  return normalizeMintUrl(url) ?? url.trim();
}
