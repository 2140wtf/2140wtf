import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { NotificationSettings } from './NotificationSettings';

const toastMock = vi.hoisted(() => vi.fn());

const push = vi.hoisted(() => ({
  enabled: false,
  enable: vi.fn(),
  disable: vi.fn(),
  syncPreferences: vi.fn(),
}));

const settings = vi.hoisted(() => ({
  value: { notificationPreferences: { reactions: true } } as Record<string, unknown>,
  updateSettings: { mutateAsync: vi.fn() },
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useEncryptedSettings', () => ({
  useEncryptedSettings: () => ({
    settings: settings.value,
    updateSettings: settings.updateSettings,
  }),
}));

vi.mock('@/hooks/usePushNotifications', () => ({
  usePushNotifications: () => ({
    enabled: push.enabled,
    enable: push.enable,
    disable: push.disable,
    syncPreferences: push.syncPreferences,
  }),
}));

vi.mock('@/hooks/useToast', () => ({
  toast: toastMock,
  useToast: () => ({ toast: toastMock }),
}));

function renderPage() {
  return render(
    <TestApp>
      <NotificationSettings />
    </TestApp>,
  );
}

/** Switch order: 0 = push, 1 = only following, 2 = reactions, … */
async function switches() {
  return screen.findAllByRole('switch');
}

function expectDestructiveToast(title: RegExp) {
  return waitFor(() => {
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringMatching(title), variant: 'destructive' }),
    );
  });
}

beforeEach(() => {
  toastMock.mockReset();
  push.enabled = false;
  push.enable.mockReset().mockResolvedValue(undefined);
  push.disable.mockReset().mockResolvedValue(undefined);
  push.syncPreferences.mockReset().mockResolvedValue({ failed: 0, total: 0 });
  settings.value = { notificationPreferences: { reactions: true } };
  settings.updateSettings.mutateAsync.mockReset().mockResolvedValue(undefined);

  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: class NotificationMock {
      static permission: NotificationPermission = 'default';
      static requestPermission = vi.fn().mockResolvedValue('granted');
    },
  });
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).Notification;
});

describe('NotificationSettings — failed writes are surfaced', () => {
  it('reports and rolls back a failed enable write', async () => {
    settings.updateSettings.mutateAsync.mockRejectedValue(new Error('relay down'));

    renderPage();

    fireEvent.click((await switches())[0]);

    await expectDestructiveToast(/Couldn't save notification settings/);
    expect(push.enable).toHaveBeenCalledTimes(1);
    // The registration we just made is undone so the toggle matches persisted state.
    await waitFor(() => expect(push.disable).toHaveBeenCalledTimes(1));
    expect((await switches())[0]).toHaveAttribute('aria-checked', 'false');
  });

  it('reports a failed disable instead of pretending push is off', async () => {
    push.enabled = true;
    push.disable.mockRejectedValue(new Error('unsubscribe failed'));

    renderPage();

    fireEvent.click((await switches())[0]);

    await expectDestructiveToast(/Couldn't turn off notifications/);
    expect(settings.updateSettings.mutateAsync).not.toHaveBeenCalled();
  });

  it('reports a failed write after a successful disable', async () => {
    push.enabled = true;
    settings.updateSettings.mutateAsync.mockRejectedValue(new Error('relay down'));

    renderPage();

    fireEvent.click((await switches())[0]);

    await expectDestructiveToast(/Couldn't save notification settings/);
    expect(push.disable).toHaveBeenCalledTimes(1);
  });

  it('reports a failed type preference write and restores the previous toggle', async () => {
    settings.updateSettings.mutateAsync.mockRejectedValue(new Error('relay down'));

    renderPage();

    fireEvent.click((await switches())[2]); // reactions (enabled by default)

    await expectDestructiveToast(/Couldn't save notification settings/);
    const rows = await switches();
    await waitFor(() => expect(rows[2]).toHaveAttribute('aria-checked', 'true'));
  });

  it('reports a failed nostr-push sync after the preference was saved', async () => {
    push.enabled = true;
    push.syncPreferences.mockResolvedValue({ failed: 7, total: 7 });

    renderPage();

    fireEvent.click((await switches())[2]);

    await expectDestructiveToast(/Couldn't sync push preferences/);
    // The NIP-78 write succeeded, so the toggle keeps the new value.
    const rows = await switches();
    await waitFor(() => expect(rows[2]).toHaveAttribute('aria-checked', 'false'));
  });

  it('reports a rejected sync call', async () => {
    push.enabled = true;
    push.syncPreferences.mockRejectedValue(new Error('rpc timeout'));

    renderPage();

    fireEvent.click((await switches())[1]); // only from people I follow

    await expectDestructiveToast(/Couldn't sync push preferences/);
  });
});
