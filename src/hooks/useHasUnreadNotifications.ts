import { useMemo } from 'react';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { Capacitor } from '@capacitor/core';

import { useCurrentUser } from './useCurrentUser';
import { useEncryptedSettings } from './useEncryptedSettings';
import { useFollowList } from './useFollowActions';
import { useReadNotificationIds, getLocalNotificationsCursor } from './useReadNotificationIds';
import { getEnabledNotificationKinds } from '@/lib/notificationKinds';

/** Cap on the unread count query — the badge renders "99+" past this. */
export const UNREAD_COUNT_CAP = 99;

function useNotificationFilters() {
  const { settings } = useEncryptedSettings();
  const { data: followData } = useFollowList();
  const prefs = settings?.notificationPreferences;

  const enabledKinds = useMemo(
    () => getEnabledNotificationKinds(prefs),
    [prefs],
  );
  const followedPubkeys = useMemo(
    () => followData?.pubkeys ?? [],
    [followData?.pubkeys],
  );
  const onlyFollowing = prefs?.onlyFollowing === true;
  const authorsFilter = onlyFollowing && followedPubkeys.length > 0
    ? followedPubkeys
    : undefined;

  return { enabledKinds, authorsFilter };
}

/**
 * Lightweight hook that checks whether the user has any unread notifications.
 * Fetches at most 1 event (using `since` to filter at the relay level),
 * making it much cheaper than loading the full notification list.
 *
 * Respects the user's per-type notification preferences so that disabled
 * types (e.g. reactions) don't trigger the unread dot.
 *
 * Real-time updates are handled by the subscription in `useNotifications`,
 * which invalidates the `notifications-unread` query key when new events
 * arrive. This hook only needs polling as a fallback.
 *
 * Use this in navigation components (sidebar, mobile bottom nav) for the dot indicator.
 * Use `useNotifications` on the actual notifications page where the full list is needed.
 */
export function useHasUnreadNotifications(): boolean {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { settings } = useEncryptedSettings();

  // Only use cursor if settings have actually loaded, otherwise null
  const remoteCursor = settings !== undefined && settings !== null
    ? (settings.notificationsCursor ?? 0)
    : null;
  const notificationsCursor = remoteCursor !== null && user
    ? Math.max(remoteCursor, getLocalNotificationsCursor(user.pubkey))
    : remoteCursor;

  const { data: followData } = useFollowList();

  const prefs = settings?.notificationPreferences;
  const notificationStyle = settings?.notificationStyle ?? 'push';

  // Derive enabled kinds from preferences so disabled types don't trigger the dot
  const enabledKinds = useMemo(
    () => getEnabledNotificationKinds(prefs),
    [prefs],
  );
  const kindsKey = [...enabledKinds].sort().join(',');

  // Authors filter: when onlyFollowing is set, restrict to followed pubkeys
  const followedPubkeys = useMemo(
    () => followData?.pubkeys ?? [],
    [followData?.pubkeys],
  );
  const onlyFollowing = prefs?.onlyFollowing === true;
  const authorsFilter = onlyFollowing && followedPubkeys.length > 0
    ? followedPubkeys
    : undefined;
  const authorsKey = authorsFilter ? authorsFilter.slice().sort().join(',') : 'all';

  const { data: hasUnread = false } = useQuery<boolean>({
    queryKey: ['notifications-unread', user?.pubkey ?? '', kindsKey, authorsKey],
    queryFn: async ({ signal }) => {
      if (!user || notificationsCursor === null) return false;

      const filter: { kinds: number[]; '#p': string[]; since: number; limit: number; authors?: string[] } = {
        kinds: enabledKinds,
        '#p': [user.pubkey],
        since: notificationsCursor + 1,
        limit: 1,
        ...(authorsFilter ? { authors: authorsFilter } : {}),
      };

      const events = await nostr.query(
        [filter],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) },
      );

      // Check that the returned event isn't from the user themselves
      return events.some((e) => e.pubkey !== user.pubkey);
    },
    enabled: !!user && notificationsCursor !== null,
    // Disable polling on native only when using persistent mode (foreground service
    // handles it). In push mode on native, poll like web since there's no service.
    refetchInterval: Capacitor.isNativePlatform() && notificationStyle === 'persistent' ? false : 60_000,
    placeholderData: (prev) => prev,
  });

  return hasUnread;
}

/**
 * Unread notification count for nav badges — the numeric sibling of
 * useHasUnreadNotifications. Counts events newer than the read cursor
 * (capped at UNREAD_COUNT_CAP) minus notifications individually marked
 * read on this device.
 *
 * The relay query is limited to UNREAD_COUNT_CAP events, so `count` can never
 * exceed the cap. When the query came back full, `atLeast` is true and the
 * badge must render "99+" — `count` alone would misleadingly read "99".
 */
export interface UnreadNotificationsCount {
  /** Unread count, clamped to UNREAD_COUNT_CAP. */
  count: number;
  /** True when at least UNREAD_COUNT_CAP unread notifications exist ("99+"). */
  atLeast: boolean;
}

export function useUnreadNotificationsCount(): UnreadNotificationsCount {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { settings } = useEncryptedSettings();
  const { readIds } = useReadNotificationIds();

  const remoteCursor = settings !== undefined && settings !== null
    ? (settings.notificationsCursor ?? 0)
    : null;
  const notificationsCursor = remoteCursor !== null && user
    ? Math.max(remoteCursor, getLocalNotificationsCursor(user.pubkey))
    : remoteCursor;

  const { enabledKinds, authorsFilter } = useNotificationFilters();
  const kindsKey = [...enabledKinds].sort().join(',');
  const authorsKey = authorsFilter ? authorsFilter.slice().sort().join(',') : 'all';

  const { data } = useQuery<{ ids: string[]; atLeast: boolean }>({
    queryKey: ['notifications-unread-ids', user?.pubkey ?? '', kindsKey, authorsKey],
    queryFn: async ({ signal }) => {
      if (!user || notificationsCursor === null) return { ids: [], atLeast: false };

      const filter: { kinds: number[]; '#p': string[]; since: number; limit: number; authors?: string[] } = {
        kinds: enabledKinds,
        '#p': [user.pubkey],
        since: notificationsCursor + 1,
        limit: UNREAD_COUNT_CAP,
        ...(authorsFilter ? { authors: authorsFilter } : {}),
      };

      const events = await nostr.query(
        [filter],
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) },
      );

      const unread = events.filter((e) => e.pubkey !== user.pubkey);
      return {
        ids: unread.map((e) => e.id),
        atLeast: unread.length >= UNREAD_COUNT_CAP,
      };
    },
    enabled: !!user && notificationsCursor !== null,
    refetchInterval: 60_000,
    placeholderData: (prev) => prev,
  });

  const ids = data?.ids;
  const atLeast = data?.atLeast ?? false;

  return useMemo(() => {
    const count = ids
      ? Math.min(ids.filter((id) => !readIds.has(id)).length, UNREAD_COUNT_CAP)
      : 0;
    return { count, atLeast: atLeast && count > 0 };
  }, [ids, atLeast, readIds]);
}
