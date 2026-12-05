import type { NostrEvent } from '@nostrify/nostrify';
import { describe, expect, it } from 'vitest';

import {
  addCalendarDays,
  calendarEventEndEpoch,
  calendarEventStartEpoch,
  compareCalendarEventsForFeed,
  formatCalendarDate,
  formatCalendarDateRange,
  isCalendarEventUpcoming,
  KIND_CALENDAR_DATE,
  KIND_CALENDAR_TIME,
  parseCalendarDate,
  parseCalendarEvent,
  type CalendarEvent,
} from '@/lib/nip29';

/** Build a parsed calendar event through the real parser. */
function calendarEvent(
  kind: typeof KIND_CALENDAR_DATE | typeof KIND_CALENDAR_TIME,
  start: string,
  end?: string,
): CalendarEvent {
  const event: NostrEvent = {
    id: 'event-id',
    pubkey: '0000000000000000000000000000000000000000000000000000000000000001',
    kind,
    tags: [
      ['d', 'test'],
      ['title', 'Test event'],
      ['start', start],
      ...(end ? [['end', end]] : []),
    ],
    content: '',
    created_at: 0,
    sig: 'sig',
  };
  const parsed = parseCalendarEvent(event);
  if (!parsed) throw new Error('test event did not parse');
  return parsed;
}

const day = (year: number, month: number, date: number) => Date.UTC(year, month - 1, date) / 1000;

describe('parseCalendarDate', () => {
  it('parses YYYY-MM-DD as UTC midnight, independent of the viewer timezone', () => {
    expect(parseCalendarDate('2026-12-11')?.toISOString()).toBe('2026-12-11T00:00:00.000Z');
  });

  it('rejects malformed and impossible dates', () => {
    expect(parseCalendarDate('2026-12-1')).toBeUndefined();
    expect(parseCalendarDate('2026-02-31')).toBeUndefined();
    expect(parseCalendarDate('not-a-date')).toBeUndefined();
  });
});

describe('formatCalendarDateRange', () => {
  it('formats a date-only label in UTC (America/Los_Angeles must still show Dec 11)', () => {
    expect(formatCalendarDate('2026-12-11')).toBe('Dec 11, 2026');
  });

  it('renders a same-day date-only range as a single day', () => {
    // The UI end picker is inclusive; CreateEventDialog publishes start + 1.
    expect(formatCalendarDateRange({ start: '2026-12-11', end: '2026-12-12' })).toBe('Dec 11, 2026');
    // Legacy events that stored the picked day as `end` collapse too.
    expect(formatCalendarDateRange({ start: '2026-12-11', end: '2026-12-11' })).toBe('Dec 11, 2026');
  });

  it('subtracts the exclusive end for a multi-day range', () => {
    expect(formatCalendarDateRange({ start: '2026-12-11', end: '2026-12-14' })).toBe(
      'Dec 11 – Dec 13, 2026',
    );
  });

  it('formats the detail-page style with the same inclusive last day', () => {
    expect(
      formatCalendarDateRange({ start: '2026-12-11', end: '2026-12-14', style: 'long' }),
    ).toBe('Friday, December 11, 2026 - Sunday, December 13, 2026');
    expect(
      formatCalendarDateRange({ start: '2026-12-11', end: '2026-12-12', style: 'long' }),
    ).toBe('Friday, December 11, 2026');
  });

  it('keeps both years when a range crosses a year boundary', () => {
    expect(formatCalendarDateRange({ start: '2026-12-30', end: '2027-01-02' })).toBe(
      'Dec 30, 2026 – Jan 1, 2027',
    );
  });
});

describe('addCalendarDays', () => {
  it('adds days in UTC across month, year, and leap-day boundaries', () => {
    expect(addCalendarDays('2026-12-11', 1)).toBe('2026-12-12');
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCalendarDays('2024-02-28', 1)).toBe('2024-02-29');
  });

  it('returns undefined for an invalid date', () => {
    expect(addCalendarDays('2026-02-31', 1)).toBeUndefined();
  });
});

describe('calendar event epochs and upcoming checks', () => {
  it('runs a date-only event with no end through the end of its start day', () => {
    const event = calendarEvent(KIND_CALENDAR_DATE, '2026-12-11');
    const start = day(2026, 12, 11);

    expect(calendarEventStartEpoch(event)).toBe(start);
    expect(calendarEventEndEpoch(event)).toBe(start + 86_400);
    // Upcoming from 00:00 UTC on its own start day (the original bug marked it
    // past the moment that midnight passed).
    expect(isCalendarEventUpcoming(event, start)).toBe(true);
    expect(isCalendarEventUpcoming(event, start + 86_399)).toBe(true);
    expect(isCalendarEventUpcoming(event, start + 86_401)).toBe(false);
  });

  it('uses the exclusive end for a multi-day date-only event', () => {
    const event = calendarEvent(KIND_CALENDAR_DATE, '2026-12-11', '2026-12-14');
    expect(calendarEventEndEpoch(event)).toBe(day(2026, 12, 14));
    expect(isCalendarEventUpcoming(event, day(2026, 12, 13))).toBe(true);
    expect(isCalendarEventUpcoming(event, day(2026, 12, 14) + 1)).toBe(false);
  });

  it('keeps timed-event epoch behaviour unchanged', () => {
    const start = day(2026, 12, 11);
    const event = calendarEvent(KIND_CALENDAR_TIME, String(start));
    expect(calendarEventStartEpoch(event)).toBe(start);
    expect(calendarEventEndEpoch(event)).toBe(start);
    expect(isCalendarEventUpcoming(event, start)).toBe(true);
    expect(isCalendarEventUpcoming(event, start + 1)).toBe(false);
  });
});

describe('compareCalendarEventsForFeed', () => {
  const now = day(2026, 12, 5);

  it('sorts a future date-only event before a past one (parseInt regression)', () => {
    const dec11 = calendarEvent(KIND_CALENDAR_DATE, '2026-12-11');
    const nov8 = calendarEvent(KIND_CALENDAR_DATE, '2026-11-08');
    expect(compareCalendarEventsForFeed(dec11, nov8, now)).toBeLessThan(0);
  });

  it('keeps a date-only event upcoming throughout its start day', () => {
    const dec11 = calendarEvent(KIND_CALENDAR_DATE, '2026-12-11');
    const nov8 = calendarEvent(KIND_CALENDAR_DATE, '2026-11-08');
    const duringStartDay = day(2026, 12, 11) + 10 * 3600;
    expect(compareCalendarEventsForFeed(dec11, nov8, duringStartDay)).toBeLessThan(0);
  });

  it('sorts upcoming soonest-first and past most-recent-first', () => {
    const dec11 = calendarEvent(KIND_CALENDAR_DATE, '2026-12-11');
    const dec12 = calendarEvent(KIND_CALENDAR_DATE, '2026-12-12');
    const nov8 = calendarEvent(KIND_CALENDAR_DATE, '2026-11-08');
    const oct1 = calendarEvent(KIND_CALENDAR_DATE, '2026-10-01');
    expect(compareCalendarEventsForFeed(dec11, dec12, now)).toBeLessThan(0);
    expect(compareCalendarEventsForFeed(nov8, oct1, now)).toBeLessThan(0);
  });

  it('leaves timed-event sort grouping start-based', () => {
    const futureTimed = calendarEvent(KIND_CALENDAR_TIME, String(now + 3600));
    const inProgressTimed = calendarEvent(KIND_CALENDAR_TIME, String(now - 3600));
    expect(compareCalendarEventsForFeed(futureTimed, inProgressTimed, now)).toBeLessThan(0);
  });
});
