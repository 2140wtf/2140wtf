/**
 * Share links that answer HTTP 200 on a static host (GitHub Pages).
 *
 * Path routes like `/nevent1…` have no file on disk, so GitHub Pages returns
 * 404 for crawlers/unfurlers (the SPA still renders through 404.html for a
 * human). Putting the identifier in the query string keeps the request on `/`,
 * which always exists and answers 200 — no rewrite host required.
 *
 *   note / profile / naddr : `${origin}/?id=${nip19}`
 *   follow link            : `${origin}/follow?npub=${npub}`
 *   external content       : `${origin}/?i=${identifier}`
 *
 * Existing path links keep working in the browser; only newly generated share
 * links use this form.
 */
export function buildShareUrl(origin: string, targetPath: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const path = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;

  if (path.startsWith('/follow/')) {
    return `${cleanOrigin}/follow?npub=${encodeURIComponent(path.slice('/follow/'.length))}`;
  }
  if (path.startsWith('/i/')) {
    return `${cleanOrigin}/?i=${encodeURIComponent(path.slice('/i/'.length))}`;
  }
  return `${cleanOrigin}/?id=${encodeURIComponent(path.slice(1))}`;
}
