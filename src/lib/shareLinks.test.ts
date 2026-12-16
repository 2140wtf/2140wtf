import { describe, expect, it } from 'vitest';

import { buildShareUrl } from './shareLinks';

describe('buildShareUrl', () => {
  it('puts NIP-19 identifiers in the query so the static host answers 200 on /', () => {
    expect(buildShareUrl('https://2140.wtf', '/nevent1abc')).toBe(
      'https://2140.wtf/?id=nevent1abc',
    );
    expect(buildShareUrl('https://2140.wtf/', '/naddr1xyz')).toBe(
      'https://2140.wtf/?id=naddr1xyz',
    );
    expect(buildShareUrl('http://localhost:5173', 'chad@example.com')).toBe(
      'http://localhost:5173/?id=chad%40example.com',
    );
  });

  it('keeps follow links on the static /follow route with a query', () => {
    expect(buildShareUrl('https://2140.wtf', '/follow/npub1abc')).toBe(
      'https://2140.wtf/follow?npub=npub1abc',
    );
  });

  it('puts external-content identifiers in ?i=', () => {
    expect(buildShareUrl('https://2140.wtf', '/i/isbn%3A9780140328721')).toBe(
      'https://2140.wtf/?i=isbn%253A9780140328721',
    );
  });
});
