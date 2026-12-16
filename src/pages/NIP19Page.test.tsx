import { render, screen } from '@testing-library/react';
import { nip19 } from 'nostr-tools';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./ProfilePage', () => ({
  ProfilePage: (props: { identifierOverride?: string; relayHints?: readonly string[] }) => (
    <div
      data-testid="profile"
      data-identifier={props.identifierOverride ?? ''}
      data-relays={JSON.stringify(props.relayHints ?? [])}
    />
  ),
}));

vi.mock('./PostDetailPage', () => ({
  PostDetailPage: () => null,
  AddrPostDetailPage: () => null,
  PostDetailShell: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  PostDetailSkeleton: () => null,
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: {} }),
}));

import { NIP19Page } from './NIP19Page';

const PUBKEY = 'a'.repeat(64);
const RELAY = 'wss://relay.example';

describe('NIP19Page profile relay hints', () => {
  it('passes nprofile embedded relays into the profile lookup', () => {
    const nprofile = nip19.nprofileEncode({ pubkey: PUBKEY, relays: [RELAY] });
    render(
      <MemoryRouter initialEntries={[`/${nprofile}`]}>
        <Routes>
          <Route path="/:nip19" element={<NIP19Page />} />
        </Routes>
      </MemoryRouter>,
    );

    const profile = screen.getByTestId('profile');
    expect(profile.getAttribute('data-identifier')).toBe(nprofile);
    expect(JSON.parse(profile.getAttribute('data-relays') ?? '[]')).toEqual([RELAY]);
  });

  it('works from the query share route via identifierOverride', () => {
    const nprofile = nip19.nprofileEncode({ pubkey: PUBKEY, relays: [RELAY] });
    render(
      <MemoryRouter>
        <NIP19Page identifierOverride={nprofile} />
      </MemoryRouter>,
    );

    const profile = screen.getByTestId('profile');
    expect(JSON.parse(profile.getAttribute('data-relays') ?? '[]')).toEqual([RELAY]);
  });
});
