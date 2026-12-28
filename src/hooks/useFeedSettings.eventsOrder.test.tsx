import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { TestApp } from '@/test/TestApp';
import { useFeedSettings } from './useFeedSettings';

const ORDER_WITH_EVENTS_NEAR_BOTTOM = [
  'feed',
  'wallet',
  'market',
  'media',
  'notifications',
  'messages',
  '2140-social',
  'bao-fund',
  'prediction-markets',
  'court',
  'polls',
  'pets',
  'lightning-observatory',
  'events',
  'btcmap',
];

describe('useFeedSettings — Events directly below Notifications', () => {
  beforeEach(() => localStorage.clear());

  it('moves Events below Notifications in a saved sidebar order', async () => {
    localStorage.setItem(
      'test-app-config',
      JSON.stringify({ sidebarOrder: ORDER_WITH_EVENTS_NEAR_BOTTOM, sidebarOrderVersion: 16 }),
    );

    const { result } = renderHook(() => useFeedSettings(), { wrapper: TestApp });

    await waitFor(() => {
      const notifIdx = result.current.orderedItems.indexOf('notifications');
      expect(result.current.orderedItems[notifIdx + 1]).toBe('events');
    });
    expect(result.current.orderedItems.indexOf('events')).toBe(
      result.current.orderedItems.indexOf('notifications') + 1,
    );
    expect(result.current.orderedItems).toContain('messages');
  });

  it('does not re-add Events when the user removed it from the menu', async () => {
    localStorage.setItem(
      'test-app-config',
      JSON.stringify({
        sidebarOrder: ORDER_WITH_EVENTS_NEAR_BOTTOM.filter((id) => id !== 'events'),
        sidebarOrderVersion: 16,
      }),
    );

    const { result } = renderHook(() => useFeedSettings(), { wrapper: TestApp });

    await waitFor(() => expect(result.current.orderedItems.length).toBeGreaterThan(0));
    expect(result.current.orderedItems).not.toContain('events');
  });
});
