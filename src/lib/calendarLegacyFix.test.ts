import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

import { buildLegacyCalendarEndFix } from './calendarLegacyFix';

const AUTHOR = 'a'.repeat(64);

function event(overrides: Partial<NostrEvent> = {}): NostrEvent {
  return {
    id: 'e'.repeat(64),
    pubkey: AUTHOR,
    kind: 31922,
    created_at: 1_700_000_000,
    content: '',
    tags: [
      ['d', 'event-1'],
      ['title', 'Test all-day'],
      ['start', '2026-12-11'],
      ['end', '2026-12-13'],
    ],
    sig: 's'.repeat(128),
    ...overrides,
  };
}

describe('buildLegacyCalendarEndFix', () => {
  it("shifts the author's date-only end by one day and preserves other tags", () => {
    const fix = buildLegacyCalendarEndFix(event(), AUTHOR);
    expect(fix?.end).toBe('2026-12-14');
    expect(fix?.tags).toContainEqual(['end', '2026-12-14']);
    expect(fix?.tags).toContainEqual(['d', 'event-1']);
    expect(fix?.tags.filter((t) => t[0] === 'end')).toHaveLength(1);
  });

  it('refuses other authors, non-date events and events without an end', () => {
    expect(buildLegacyCalendarEndFix(event(), 'b'.repeat(64))).toBeNull();
    expect(buildLegacyCalendarEndFix(event({ kind: 31923 }), AUTHOR)).toBeNull();
    expect(buildLegacyCalendarEndFix(event({ tags: [['start', '2026-12-11']] }), AUTHOR)).toBeNull();
  });

  it('refuses an invalid end date', () => {
    expect(buildLegacyCalendarEndFix(event({ tags: [['start', '2026-12-11'], ['end', '2026-02-30']] }), AUTHOR)).toBeNull();
  });
});
