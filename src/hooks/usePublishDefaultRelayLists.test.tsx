import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  publishEvent: vi.fn(),
  updateConfig: vi.fn(),
  setQueryData: vi.fn(),
  invalidateQueries: vi.fn(),
  user: { pubkey: 'a'.repeat(64) },
  enabled: true,
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    setQueryData: mocks.setQueryData,
    invalidateQueries: mocks.invalidateQueries,
  }),
}));
vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutateAsync: mocks.publishEvent }),
}));
vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ isEnabled: () => mocks.enabled }),
}));
vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ updateConfig: mocks.updateConfig }),
}));
vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: mocks.user }),
}));

import { APP_INDEXER_RELAYS, APP_RELAYS, APP_DM_INBOX_RELAYS } from '@/lib/appRelays';
import { usePublishDefaultRelayLists } from './usePublishDefaultRelayLists';

beforeEach(() => {
  mocks.publishEvent.mockImplementation(async (template: { kind: number }) => ({
    id: 'e'.repeat(64),
    pubkey: mocks.user.pubkey,
    kind: template.kind,
    created_at: 1_700_000_000,
    content: '',
    tags: [],
    sig: 'f'.repeat(128),
  }));
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.enabled = true;
  mocks.user = { pubkey: 'a'.repeat(64) };
});

describe('usePublishDefaultRelayLists', () => {
  it('publishes kind 10002 and 10050 to app write relays + indexers and seeds local config', async () => {
    const { result } = renderHook(() => usePublishDefaultRelayLists());

    let outcome;
    await act(async () => {
      outcome = await result.current(mocks.user.pubkey);
    });

    expect(outcome).toMatchObject({ attempted: true, relayListPublished: true, dmListPublished: true });
    expect(mocks.publishEvent).toHaveBeenCalledTimes(2);

    const expectedRelays = [...APP_RELAYS.relays.map((r) => r.url), ...APP_INDEXER_RELAYS];
    const [nip65Call, dmCall] = mocks.publishEvent.mock.calls.map(([template]) => template);
    expect(nip65Call).toMatchObject({
      kind: 10002,
      content: '',
      tags: APP_RELAYS.relays.map((r) => ['r', r.url]),
      relays: expectedRelays,
    });
    expect(dmCall).toMatchObject({
      kind: 10050,
      content: '',
      tags: APP_DM_INBOX_RELAYS.map((url) => ['relay', url]),
      relays: expectedRelays,
    });

    expect(mocks.updateConfig).toHaveBeenCalledTimes(1);
    expect(mocks.setQueryData).toHaveBeenCalledWith(
      ['relayList', mocks.user.pubkey],
      expect.objectContaining({ kind: 10002, created_at: 1_700_000_000 }),
    );
  });

  it('does not publish when the active pubkey does not match the expected signup key', async () => {
    const { result } = renderHook(() => usePublishDefaultRelayLists());
    await act(async () => {
      await result.current('b'.repeat(64));
    });
    expect(mocks.publishEvent).not.toHaveBeenCalled();
    expect(mocks.updateConfig).not.toHaveBeenCalled();
  });

  it('respects the publishRelayList preference', async () => {
    mocks.enabled = false;
    const { result } = renderHook(() => usePublishDefaultRelayLists());
    let outcome;
    await act(async () => {
      outcome = await result.current(mocks.user.pubkey);
    });
    expect(outcome).toMatchObject({ attempted: false, relayListPublished: false, dmListPublished: false });
    expect(mocks.publishEvent).not.toHaveBeenCalled();
  });

  it('reports a kind-10002 failure while still attempting the DM inbox list', async () => {
    mocks.publishEvent.mockImplementation(async (template: { kind: number }) => {
      if (template.kind === 10002) throw new Error('rejected');
      return {
        id: 'e'.repeat(64),
        pubkey: mocks.user.pubkey,
        kind: template.kind,
        created_at: 1_700_000_000,
        content: '',
        tags: [],
        sig: 'f'.repeat(128),
      };
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => usePublishDefaultRelayLists());
    let outcome;
    await act(async () => {
      outcome = await result.current(mocks.user.pubkey);
    });
    expect(outcome).toMatchObject({ attempted: true, relayListPublished: false, dmListPublished: true });
    expect((outcome as { error?: Error }).error).toBeInstanceOf(Error);
    expect(mocks.updateConfig).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
