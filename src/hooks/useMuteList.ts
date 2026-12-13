import { useNostr } from '@nostrify/react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { NostrEvent, NostrFilter, NostrSigner } from '@nostrify/nostrify';
import { nip19 } from 'nostr-tools';

import { useCurrentUser } from './useCurrentUser';
import { useNostrPublish } from './useNostrPublish';
import { usePublishPreferences } from './usePublishPreferences';
import { useNostrStorage } from './useNostrStorage';
import { useAppContext } from './useAppContext';
import { fetchFreshEvent } from '@/lib/fetchFreshEvent';
import { isNostrId } from '@/lib/nostrId';
import { getStorageKey } from '@/lib/storageKey';

export interface MuteListItem {
  type: 'pubkey' | 'hashtag' | 'word' | 'thread';
  value: string;
}

/** Build the in-memory cache key for placeholder mute list items. */
export function getMuteCacheKey(appId: string): string {
  return getStorageKey(appId, 'muteListCache');
}

/**
 * Decrypted mute items are privacy-sensitive: they say who the user blocked
 * and which conversations they hid. Persisting that to localStorage would put
 * it in the clear next to the encrypted relay copy, so the instant-apply
 * placeholder lives in memory for the session only.
 */
const mutedItemsCache = new Map<string, { pubkey: string; items: MuteListItem[] }>();

/** Read cached mute items for a given user. */
function getCachedMuteItems(cacheKey: string, pubkey: string): MuteListItem[] | undefined {
  const cached = mutedItemsCache.get(cacheKey);
  return cached?.pubkey === pubkey ? cached.items : undefined;
}

/** Cache decrypted mute items for instant application this session. */
export function setCachedMuteItems(appId: string, pubkey: string, items: MuteListItem[]): void {
  mutedItemsCache.set(getMuteCacheKey(appId), { pubkey, items });
}

/** Parse decrypted mute list tags into structured items. */
export function parseMuteTags(tags: string[][]): MuteListItem[] {
  const items: MuteListItem[] = [];
  for (const tag of tags) {
    const [tagName, value] = tag;
    if (!value) continue;
    switch (tagName) {
      // Pubkey and event-id mute entries must be valid 64-char hex — anything
      // else would crash nip19 encoders in the mute-list management UI.
      case 'p': if (isNostrId(value)) items.push({ type: 'pubkey', value }); break;
      case 't': items.push({ type: 'hashtag', value }); break;
      case 'word': items.push({ type: 'word', value }); break;
      case 'e': if (isNostrId(value)) items.push({ type: 'thread', value }); break;
    }
  }
  return items;
}

/**
 * Detect whether encrypted content uses NIP-04 (legacy) or NIP-44 encoding.
 * NIP-51 says: "Clients can automatically discover if the encryption is NIP-04
 * or NIP-44 by searching for 'iv' in the ciphertext."
 */
function isNip04Encrypted(content: string): boolean {
  return content.includes('?iv=');
}

/**
 * Decrypt encrypted content from a kind 10000 event, handling both NIP-44 and
 * legacy NIP-04 formats for backward compatibility per NIP-51.
 */
async function decryptContent(
  content: string,
  signer: NostrSigner,
  pubkey: string,
): Promise<string | null> {
  if (!content) return null;

  try {
    if (isNip04Encrypted(content)) {
      // NIP-04 legacy encryption
      if (signer.nip04) {
        return await signer.nip04.decrypt(pubkey, content);
      }
      console.warn('Mute list uses NIP-04 encryption but signer does not support nip04');
      return null;
    } else {
      // NIP-44 encryption
      if (signer.nip44) {
        return await signer.nip44.decrypt(pubkey, content);
      }
      console.warn('Mute list uses NIP-44 encryption but signer does not support nip44');
      return null;
    }
  } catch (error) {
    console.error('Failed to decrypt mute list content:', error);
    return null;
  }
}

/**
 * Parse all mute items from a kind 10000 event, combining both public tags
 * and encrypted (private) content per NIP-51.
 */
async function getAllMuteItems(
  event: NostrEvent | null,
  signer: NostrSigner,
  pubkey: string,
  options: { strict?: boolean } = {},
): Promise<MuteListItem[]> {
  if (!event) return [];

  // Parse public tags from the event
  const publicItems = parseMuteTags(event.tags);

  // Parse private (encrypted) items from the content
  let privateItems: MuteListItem[] = [];
  if (event.content) {
    const decrypted = await decryptContent(event.content, signer, pubkey);
    if (decrypted === null) {
      // A read failure must not look like "no mutes": mutating from an empty
      // baseline would publish a list that deletes every existing entry.
      if (options.strict) {
        throw new Error('Could not decrypt your mute list — it was left untouched. Try again when your signer is available.');
      }
    } else {
      try {
        const tags = JSON.parse(decrypted) as string[][];
        privateItems = parseMuteTags(tags);
      } catch (error) {
        console.error('Failed to parse decrypted mute list content:', error);
        if (options.strict) {
          throw new Error('Your mute list could not be read — it was left untouched.');
        }
      }
    }
  }

  // Deduplicate: combine public + private, removing duplicates
  const seen = new Set<string>();
  const combined: MuteListItem[] = [];
  for (const item of [...publicItems, ...privateItems]) {
    const key = `${item.type}:${item.value}`;
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(item);
    }
  }

  return combined;
}

/**
 * Hook to manage NIP-51 mute lists (kind 10000)
 * All mute items are encrypted for privacy
 */
export function useMuteList() {
  const { nostr } = useNostr();
  const { user } = useCurrentUser();
  const { config } = useAppContext();
  const queryClient = useQueryClient();
  const { mutateAsync: publishEvent } = useNostrPublish();
  const { isEnabled } = usePublishPreferences();
  const mutesEnabled = isEnabled('mutes');
  const { store } = useNostrStorage();
  const cacheKey = getMuteCacheKey(config.appId);

  // Placeholder from the session cache so mutes apply immediately after the
  // first decrypt of this tab.
  const cachedItems = user ? getCachedMuteItems(cacheKey, user.pubkey) : undefined;

  // Query the current mute list
  const query = useQuery({
    queryKey: ['muteList', user?.pubkey],
    queryFn: async () => {
      if (!user) return null;

      const filter: NostrFilter = {
        kinds: [10000],
        authors: [user.pubkey],
        limit: 1,
      };

      const events = await nostr.query([filter]);
      if (events.length === 0) return null;

      return events[0];
    },
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
  });

  // Parse mute list into structured items (public tags + encrypted content)
  const muteItems = useQuery({
    queryKey: ['muteItems', query.data?.id],
    queryFn: async () => {
      const event = query.data;
      if (!event || !user) return [];

      const items = await getAllMuteItems(event, user.signer, user.pubkey);

      // Keep the decrypted list in memory for this session so muting applies
      // instantly on later mounts. It is deliberately not written to disk.
      setCachedMuteItems(config.appId, user.pubkey, items);

      return items;
    },
    enabled: !!query.data && !!user,
    placeholderData: cachedItems,
  });

  /**
   * Run one read-modify-write against the mute list, serialized per pubkey.
   *
   * Each entry point used to read and publish independently, so two quick
   * blocks could both start from the same snapshot and the later publish would
   * silently drop the earlier one. `mutate` returns `null` to mean "no change".
   */
  const commitMuteItems = async (
    mutate: (current: MuteListItem[]) => MuteListItem[] | null,
  ): Promise<{ added: number; removed: number }> => {
    if (!user) throw new Error('User not logged in');
    if (!mutesEnabled) {
      throw new Error('Mute list publishing is off. Turn on “Mute list” in Settings → Privacy & Publishing.');
    }

    return serializeMuteWrite(user.pubkey, async () => {
      const prev = await fetchFreshEvent(
        nostr,
        { kinds: [10000], authors: [user.pubkey] },
        { store },
      );
      // `strict` aborts instead of treating an undecryptable list as empty:
      // publishing from an empty baseline would delete every existing mute.
      const current = await getAllMuteItems(prev, user.signer, user.pubkey, { strict: true });

      const next = mutate(current);
      if (!next) return { added: 0, removed: 0 };

      await updateMuteList(next, prev);
      // Cache only after the publish lands, so a failed write cannot leave a
      // phantom block behind.
      setCachedMuteItems(config.appId, user.pubkey, next);

      const before = new Set(current.map(muteItemKey));
      const after = new Set(next.map(muteItemKey));
      return {
        added: [...after].filter((key) => !before.has(key)).length,
        removed: [...before].filter((key) => !after.has(key)).length,
      };
    });
  };

  // Add item to mute list
  const addMute = useMutation({
    mutationFn: async (item: MuteListItem) => {
      const normalized = normalizeMuteItem(item);
      if (!normalized) throw new Error(`Invalid ${item.type} value: ${item.value}`);
      await commitMuteItems((current) =>
        current.some((i) => muteItemKey(i) === muteItemKey(normalized))
          ? null
          : [...current, normalized],
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['muteList', user?.pubkey] });
    },
  });

  // Bulk-add arbitrary mute items (pubkey, thread, word, hashtag) in a single
  // publish. Used by the "block" flow so an author + conversation update is
  // one kind-10000 event, not two racing ones.
  const addMutes = useMutation<number, Error, MuteListItem[]>({
    mutationFn: async (items: MuteListItem[]): Promise<number> => {
      const normalized: MuteListItem[] = [];
      const seen = new Set<string>();
      for (const item of items) {
        const next = normalizeMuteItem(item);
        if (!next || seen.has(muteItemKey(next))) continue;
        seen.add(muteItemKey(next));
        normalized.push(next);
      }
      if (normalized.length === 0) return 0;

      const result = await commitMuteItems((current) => {
        const existing = new Set(current.map(muteItemKey));
        const toAdd = normalized.filter((i) => !existing.has(muteItemKey(i)));
        return toAdd.length === 0 ? null : [...current, ...toAdd];
      });

      return result.added;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['muteList', user?.pubkey] });
    },
  });

  // Bulk-remove mute items in a single publish (undoing a block).
  const removeMutes = useMutation<number, Error, MuteListItem[]>({
    mutationFn: async (items: MuteListItem[]): Promise<number> => {
      const keys = new Set<string>();
      for (const item of items) {
        const normalized = normalizeMuteItem(item);
        if (normalized) keys.add(muteItemKey(normalized));
        // Tolerate unnormalized values already stored by another client.
        keys.add(muteItemKey(item));
      }
      if (keys.size === 0) return 0;

      const result = await commitMuteItems((current) => {
        const next = current.filter((i) => !keys.has(muteItemKey(i)));
        return next.length === current.length ? null : next;
      });

      return result.removed;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['muteList', user?.pubkey] });
    },
  });

  // Remove item from mute list
  const removeMute = useMutation({
    mutationFn: async (item: MuteListItem) => {
      const normalized = normalizeMuteItem(item);
      const keys = new Set([muteItemKey(item)]);
      if (normalized) keys.add(muteItemKey(normalized));
      await commitMuteItems((current) => {
        const next = current.filter((i) => !keys.has(muteItemKey(i)));
        return next.length === current.length ? null : next;
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['muteList', user?.pubkey] });
    },
  });

  // Bulk-add many pubkeys to the mute list in a single publish.
  // Returns the count of pubkeys newly muted (excluding ones already muted).
  const muteManyPubkeys = useMutation<number, Error, string[]>({
    mutationFn: async (pubkeys: string[]): Promise<number> => {
      const normalized = new Set<string>();
      for (const pk of pubkeys) {
        if (!pk) continue;
        const np = normalizePubkey(pk);
        if (np) normalized.add(np);
      }
      if (normalized.size === 0) return 0;

      const result = await commitMuteItems((current) => {
        const existing = new Set(current.filter((i) => i.type === 'pubkey').map((i) => i.value));
        const toAdd: MuteListItem[] = [...normalized]
          .filter((pk) => !existing.has(pk))
          .map((value) => ({ type: 'pubkey', value }));
        return toAdd.length === 0 ? null : [...current, ...toAdd];
      });

      return result.added;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['muteList', user?.pubkey] });
    },
  });

  // Update entire mute list
  const updateMuteList = async (items: MuteListItem[], prev: NostrEvent | null) => {
    if (!user) throw new Error('User not logged in');
    if (!mutesEnabled) {
      // Throwing (rather than toasting and returning) keeps callers from
      // reporting success and writing an optimistic cache for a publish that
      // never happened.
      throw new Error('Mute list publishing is off. Turn on “Mute list” in Settings → Privacy & Publishing.');
    }

    const tags: string[][] = [];

    for (const item of items) {
      const tag = [
        item.type === 'pubkey' ? 'p' :
        item.type === 'hashtag' ? 't' :
        item.type === 'word' ? 'word' :
        'e',
        item.value,
      ];
      tags.push(tag);
    }

    // Encrypt all mutes with NIP-44. We intentionally do NOT fall back to
    // NIP-04 for encryption: NIP-04 is weak and we require a modern signer.
    // The decrypt path still supports NIP-04 so legacy lists can be read.
    if (!user.signer.nip44) {
      throw new Error('Your signer does not support NIP-44 encryption, which mute lists require.');
    }
    const plaintext = JSON.stringify(tags);
    const content = await user.signer.nip44.encrypt(user.pubkey, plaintext);

    await publishEvent({
      kind: 10000,
      content,
      tags: [],
      prev: prev ?? undefined,
      // Kind 10000 is replaceable. A publish in the same second as `prev` can
      // tie and relays keep the lower id, silently discarding this update.
      created_at: Math.max(Math.floor(Date.now() / 1000), (prev?.created_at ?? 0) + 1),
    });
  };

  // Check if a specific item is muted
  const isMuted = (type: MuteListItem['type'], value: string): boolean => {
    const items = muteItems.data || [];
    return items.some((item) => item.type === type && item.value === value);
  };

  // Get all muted pubkeys
  const mutedPubkeys = (): string[] => {
    const items = muteItems.data || [];
    return items.filter((item) => item.type === 'pubkey').map((item) => item.value);
  };

  // Get all muted hashtags
  const mutedHashtags = (): string[] => {
    const items = muteItems.data || [];
    return items.filter((item) => item.type === 'hashtag').map((item) => item.value);
  };

  // Get all muted words
  const mutedWords = (): string[] => {
    const items = muteItems.data || [];
    return items.filter((item) => item.type === 'word').map((item) => item.value);
  };

  // Get all muted threads
  const mutedThreads = (): string[] => {
    const items = muteItems.data || [];
    return items.filter((item) => item.type === 'thread').map((item) => item.value);
  };

  return {
    muteList: query.data,
    muteItems: muteItems.data || [],
    isLoading: query.isLoading || muteItems.isLoading,
    isError: query.isError || muteItems.isError,
    error: query.error || muteItems.error,
    addMute,
    removeMute,
    muteManyPubkeys,
    addMutes,
    removeMutes,
    isMuted,
    mutedPubkeys,
    mutedHashtags,
    mutedWords,
    mutedThreads,
  };
}

/**
 * Normalize a pubkey value that might be hex or npub/nprofile.
 *
 * Returns `undefined` when the value isn't a recognisable pubkey form. The
 * previous behaviour of returning the original (invalid) string silently
 * polluted the mute list with garbage that crashed `nip19.npubEncode`
 * downstream in rendering — callers must now drop the entry.
 */
function normalizePubkey(value: string): string | undefined {
  // If it's a valid hex pubkey, return as-is.
  if (isNostrId(value)) {
    return value;
  }

  // If it's an npub or nprofile, try to decode it
  if (value.startsWith('npub1') || value.startsWith('nprofile1')) {
    try {
      const decoded = nip19.decode(value);
      if (decoded.type === 'npub') {
        return decoded.data;
      } else if (decoded.type === 'nprofile') {
        return decoded.data.pubkey;
      }
    } catch (error) {
      console.warn('Failed to decode npub/nprofile:', error);
    }
  }

  return undefined;
}

/**
 * Normalize an event ID that might be hex or note/nevent.
 *
 * Returns `undefined` when the value isn't a recognisable event-id form.
 * See {@link normalizePubkey} for why we no longer fall through to the
 * original string.
 */
function normalizeEventId(value: string): string | undefined {
  // If it's a valid hex event ID, return as-is.
  if (isNostrId(value)) {
    return value;
  }

  // If it's a note or nevent, try to decode it
  if (value.startsWith('note1') || value.startsWith('nevent1')) {
    try {
      const decoded = nip19.decode(value);
      if (decoded.type === 'note') {
        return decoded.data;
      } else if (decoded.type === 'nevent') {
        return decoded.data.id;
      }
    } catch (error) {
      console.warn('Failed to decode note/nevent:', error);
    }
  }

  return undefined;
}

/** Stable identity for a mute entry, used for dedup and diffing. */
function muteItemKey(item: MuteListItem): string {
  return `${item.type}:${item.value}`;
}

/**
 * Normalize a mute entry to the form stored on relays. Returns `undefined` for
 * values that cannot be represented (invalid pubkey or event id), so callers
 * can drop them rather than poisoning the list with unrenderable entries.
 */
function normalizeMuteItem(item: MuteListItem): MuteListItem | undefined {
  if (item.type === 'pubkey') {
    const value = normalizePubkey(item.value);
    return value ? { type: 'pubkey', value } : undefined;
  }
  if (item.type === 'thread') {
    const value = normalizeEventId(item.value);
    return value ? { type: 'thread', value } : undefined;
  }
  return item.value ? item : undefined;
}

/**
 * Serialize mute-list writes per user.
 *
 * Every write is a full read-modify-write of a replaceable event. TanStack
 * Query does not queue mutations, so two quick blocks (or a block plus a
 * "mute conversation") would both read the same snapshot and the later publish
 * would silently drop the earlier entry. The chain makes the read+write atomic
 * across every component that uses this hook.
 */
const muteWriteChains = new Map<string, Promise<unknown>>();

function serializeMuteWrite<T>(pubkey: string, fn: () => Promise<T>): Promise<T> {
  const previous = muteWriteChains.get(pubkey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(fn);
  // Keep the chain alive regardless of this write's outcome.
  muteWriteChains.set(pubkey, next.catch(() => undefined));
  return next;
}
