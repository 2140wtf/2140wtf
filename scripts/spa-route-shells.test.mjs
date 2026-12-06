import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { SPA_ROUTE_SHELLS } from './spa-route-shells.mjs';

/**
 * GitHub Pages cannot rewrite, so every static surface must ship a pre-built
 * shell or its direct URL answers 404 (the SPA still renders, but link
 * unfurlers, crawlers and agents are told the page does not exist). This test
 * keeps the shell list in step with the router: adding a static route without
 * a shell fails the gate instead of silently shipping a 404.
 *
 * Dynamic routes (id/param/wildcard) are intentionally excluded — an id in
 * the path cannot be pre-generated.
 */
function staticRouterPaths() {
  const source = readFileSync(resolve(process.cwd(), 'src/AppRouter.tsx'), 'utf8');
  const paths = [...source.matchAll(/path="([^"]+)"/g)].map((m) => m[1]);
  return [...new Set(
    paths
      .filter((path) => path !== '/' && !path.includes(':') && !path.includes('*')),
  )].map((path) => path.replace(/^\//, ''));
}

describe('SPA route shells', () => {
  it('covers every static route in the router', () => {
    const missing = staticRouterPaths().filter((route) => !SPA_ROUTE_SHELLS.includes(route));
    expect(missing).toEqual([]);
  });

  it('contains no dynamic or duplicate entries', () => {
    expect(new Set(SPA_ROUTE_SHELLS).size).toBe(SPA_ROUTE_SHELLS.length);
    for (const route of SPA_ROUTE_SHELLS) {
      expect(route, `shell "${route}" must be a relative path`).not.toMatch(/^\//);
      expect(route, `shell "${route}" must not be dynamic`).not.toMatch(/[:*]/);
    }
  });
});
