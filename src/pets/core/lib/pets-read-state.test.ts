import { describe, expect, it } from 'vitest';

import { resolvePetsReadState, type PetsReadStateInput } from './pets-read-state';

const base: PetsReadStateInput = {
  hasProfile: false,
  profileLoading: false,
  profileRemoteResolved: false,
  profileRemoteError: null,
  collectionLoading: false,
  collectionRemoteResolved: false,
  collectionRemoteError: null,
  collectionFetching: false,
  companionCount: 0,
};

describe('resolvePetsReadState', () => {
  it('treats a cold cache with the relay still pending as syncing, never adoption', () => {
    expect(resolvePetsReadState(base)).toBe('profile-syncing');
  });

  it('treats a failed profile read with no cache as an error, never adoption', () => {
    expect(resolvePetsReadState({
      ...base,
      profileRemoteResolved: true,
      profileRemoteError: new Error('relay down'),
    })).toBe('profile-error');
  });

  it('keeps a known profile when its background refetch failed', () => {
    expect(resolvePetsReadState({
      ...base,
      hasProfile: true,
      profileRemoteResolved: true,
      profileRemoteError: new Error('relay down'),
      collectionRemoteResolved: true,
      companionCount: 1,
    })).toBe('ready');
  });

  it('treats an unresolved collection read as syncing, never "no pets"', () => {
    expect(resolvePetsReadState({
      ...base,
      hasProfile: true,
      profileRemoteResolved: true,
      collectionRemoteResolved: false,
    })).toBe('companions-syncing');
  });

  it('treats a failed collection read with no cached pets as an error, never adoption', () => {
    expect(resolvePetsReadState({
      ...base,
      hasProfile: true,
      profileRemoteResolved: true,
      collectionRemoteResolved: true,
      collectionRemoteError: new Error('relay down'),
    })).toBe('companions-error');
  });

  it('offers adoption only after both reads resolved successfully', () => {
    expect(resolvePetsReadState({
      ...base,
      profileRemoteResolved: true,
      collectionRemoteResolved: true,
    })).toBe('no-profile');

    expect(resolvePetsReadState({
      ...base,
      hasProfile: true,
      profileRemoteResolved: true,
      collectionRemoteResolved: true,
    })).toBe('no-companions');
  });

  it('preserves cached companions when the relay refetch failed', () => {
    expect(resolvePetsReadState({
      ...base,
      hasProfile: true,
      profileRemoteResolved: true,
      collectionRemoteResolved: true,
      collectionRemoteError: new Error('relay down'),
      companionCount: 2,
    })).toBe('ready');
  });
});
