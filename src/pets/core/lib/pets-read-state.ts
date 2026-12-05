/**
 * Resolve the top-level read state for the Pets page.
 *
 * The profile and collection hooks read IndexedDB and relays independently.
 * An empty result is only meaningful after the corresponding relay read has
 * settled. Before that it means "still syncing", and after a failure it means
 * "couldn't load" — never "this user has no pet". Rendering the adoption
 * picker in either case risks creating a duplicate pet.
 */
export type PetsReadState =
  | 'profile-loading'
  | 'profile-syncing'
  | 'profile-error'
  | 'companions-loading'
  | 'companions-syncing'
  | 'companions-error'
  | 'no-profile'
  | 'no-companions'
  | 'ready';

export interface PetsReadStateInput {
  /** Whether a parsed profile is available (cache, IndexedDB, or relay). */
  hasProfile: boolean;
  /** The local-store React Query is loading. */
  profileLoading: boolean;
  /** The profile relay lookup has settled (success or failure). */
  profileRemoteResolved: boolean;
  /** The profile relay lookup failed. Ignored when a profile is known. */
  profileRemoteError: unknown;
  /** The collection's local-store React Query is loading. */
  collectionLoading: boolean;
  /** The collection relay lookup has settled (success or failure). */
  collectionRemoteResolved: boolean;
  /** The collection relay lookup failed. Ignored when companions are known. */
  collectionRemoteError: unknown;
  /** The collection query is actively fetching. */
  collectionFetching: boolean;
  /** Number of known companions. */
  companionCount: number;
}

export function resolvePetsReadState(input: PetsReadStateInput): PetsReadState {
  // A cold cache with the relay lookup still in flight is syncing, not empty.
  if (!input.hasProfile && !input.profileRemoteResolved) return 'profile-syncing';
  if (input.profileLoading) return 'profile-loading';

  // A failed profile read must never fall through to adoption when nothing is
  // known. A known profile is always preserved for display.
  if (!input.hasProfile && input.profileRemoteError) return 'profile-error';

  if (input.collectionLoading) return 'companions-loading';

  // Gate the zero-companion state on the collection relay read. This is what
  // prevents a slow/failed relay from looking like "no pets". Known cached
  // companions keep the dashboard visible while the refetch is in flight.
  if (input.companionCount === 0 && !input.collectionRemoteResolved) return 'companions-syncing';
  if (input.companionCount === 0 && input.collectionRemoteError) return 'companions-error';

  // Both relay reads settled. This is the only point where "no pet" is real.
  if (!input.hasProfile) return 'no-profile';
  if (input.collectionFetching && input.companionCount === 0) return 'companions-syncing';
  if (input.companionCount === 0) return 'no-companions';
  return 'ready';
}
