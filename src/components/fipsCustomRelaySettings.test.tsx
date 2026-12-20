import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RelayPicker } from './RelayPicker';
import { GroupChatRelaySettings } from './group-chat/GroupChatRelaySettings';
import { PetsRelaySettings } from './pets/PetsRelaySettings';

const h = vi.hoisted(() => {
  const state: { config: Record<string, unknown> } = { config: {} };
  const updateConfig = vi.fn((updater: unknown) => {
    state.config =
      typeof updater === 'function'
        ? (updater as (current: Record<string, unknown>) => Record<string, unknown>)(state.config)
        : (updater as Record<string, unknown>);
  });
  const updateSettingsMutate = vi.fn();
  return { state, updateConfig, updateSettingsMutate };
});

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: h.state.config, updateConfig: h.updateConfig }),
}));
vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: null }),
}));
vi.mock('@/hooks/useEncryptedSettings', () => ({
  useEncryptedSettings: () => ({ updateSettings: { mutate: h.updateSettingsMutate } }),
}));

const BARE_FIPS = 'npub1test.fips:7777';
const NORMALISED_FIPS = 'ws://npub1test.fips:7777';

function addBareMeshRelay() {
  const input = screen.getByPlaceholderText('wss://relay.example.com');
  fireEvent.change(input, { target: { value: BARE_FIPS } });
  const add = screen.getByRole('button', { name: /add/i }) as HTMLButtonElement;
  expect(add.disabled).toBe(false);
  fireEvent.click(add);
}

describe('custom relay settings accept bare FIPS mesh hosts', () => {
  beforeEach(() => {
    h.updateConfig.mockClear();
    h.updateSettingsMutate.mockClear();
    h.state.config = {
      relayMetadata: { relays: [], updatedAt: 0 },
      useAppRelays: false,
      useUserRelays: false,
      marketplaceRelays: [],
      groupChatRelays: [],
      petsRelays: [],
    };
  });

  afterEach(() => {
    cleanup();
  });

  it('RelayPicker normalises a bare mesh host to ws://', () => {
    render(<RelayPicker selected={[]} onChange={vi.fn()} />);
    addBareMeshRelay();
    expect(h.state.config.marketplaceRelays).toEqual([NORMALISED_FIPS]);
  });

  it('GroupChatRelaySettings normalises a bare mesh host to ws://', () => {
    render(<GroupChatRelaySettings />);
    addBareMeshRelay();
    expect(h.state.config.groupChatRelays).toEqual([NORMALISED_FIPS]);
  });

  it('PetsRelaySettings normalises a bare mesh host to ws://', () => {
    render(<PetsRelaySettings />);
    addBareMeshRelay();
    expect(h.state.config.petsRelays).toEqual([NORMALISED_FIPS]);
  });
});
