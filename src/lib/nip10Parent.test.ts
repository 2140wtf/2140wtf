import { describe, expect, it } from 'vitest';

import { parentEventId } from './nip10Parent';

function event(tags: string[][]) {
  return { tags };
}

describe('parentEventId', () => {
  it('prefers the reply-marked e tag', () => {
    expect(
      parentEventId(
        event([
          ['e', 'root', '', 'root'],
          ['e', 'parent', '', 'reply'],
        ]),
      ),
    ).toBe('parent');
  });

  it('uses the last e tag when no marker is present (root first, parent last)', () => {
    expect(
      parentEventId(
        event([
          ['e', 'root'],
          ['e', 'parent'],
        ]),
      ),
    ).toBe('parent');
  });

  it('handles a single e tag (NIP-22 comments, top-level NIP-10 replies)', () => {
    expect(parentEventId(event([['e', 'only']]))).toBe('only');
  });

  it('ignores empty values and unrelated tags', () => {
    expect(parentEventId(event([['p', 'someone'], ['e', '']]))).toBeUndefined();
    expect(parentEventId(event([['p', 'someone']]))).toBeUndefined();
  });
});
