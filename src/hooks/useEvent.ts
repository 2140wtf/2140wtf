import { useMemo } from 'react';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';
import { ZAPSTORE_RELAY, APP_INDEXER_RELAYS, getEffectiveRelays } from '@/lib/appRelays';
import { queryWithReachability, type RelayReadResult } from '@/lib/relayQuery';
import { useAppContext } from '@/hooks/useAppContext';
import { useNostrStorage } from '@/hooks/useNostrStorage';
import { useCacheFirstSeed } from '@/hooks/useCacheFirstSeed';

/** Kinds whose canonical home is the Zapstore relay. */
const ZAPSTORE_KINDS = [32267, 30063, 3063];

/**
 * Pause before retrying a miss on a cold page load. A freshly signed-in tab
 * fires a burst of relay queries (contact list, profile, wallet, NIP-61 info)
 * while the sockets are still dialing, so every source can time out at once
 * even though the relays have the event. The retry runs after the burst has
 * settled and is what keeps an out-of-set track from rendering
 * "Event not found".
 */
const COLD_START_RETRY_DELAY_MS = 1000;

/** Public relays used only to discover an author's NIP-65 outbox list. */
const OUTBOX_DISCOVERY_RELAYS = [
  'wss://relay.dreamith.to/',
  'wss://nos.lol/',
  // public NIP-65 indexers help locate a kind 10002 that is not on the
  // general relays; purplepag.es was removed after earlier dead benchmarks.
  ...APP_INDEXER_RELAYS,
];

interface QueryableNostr {
  query: (filters: NostrFilter[], opts?: { signal?: AbortSignal }) => Promise<NostrEvent[]>;
  relay: (url: string) => {
    query: (filters: NostrFilter[], opts?: { signal?: AbortSignal }) => Promise<NostrEvent[]>;
  };
}

/** A source that threw instead of resolving: nothing read, nothing answered. */
function failedRead<T>(): RelayReadResult<T> {
  return { data: [], relayReachable: false };
}

/** Outcome of a relay-set read: the events plus whether any relay answered. */
interface RelaySetRead {
  events: NostrEvent[];
  /**
   * True when at least one relay completed its read (reached EOSE) before the
   * deadline. False means every relay timed out or rejected, so an empty
   * result says nothing about whether the event exists.
   */
  answered: boolean;
}

/**
 * Query relays independently so one relay that never sends EOSE cannot discard
 * events already returned by healthier relays when a grouped query times out.
 */
async function queryRelaySet(
  nostr: QueryableNostr,
  relayUrls: string[],
  filters: NostrFilter[],
  signal: AbortSignal,
): Promise<RelaySetRead> {
  const urls = [...new Set(relayUrls)].slice(0, 8);
  if (urls.length === 0 || signal.aborted) return { events: [], answered: false };

  return new Promise<RelaySetRead>((resolve) => {
    const controller = new AbortController();
    let pending = urls.length;
    let settled = false;
    let answered = false;

    const finish = (events: NostrEvent[], relayAnswered: boolean) => {
      if (settled) return;
      answered = answered || relayAnswered;
      if (events.length > 0) {
        settled = true;
        controller.abort();
        resolve({ events, answered: true });
        return;
      }
      pending -= 1;
      if (pending === 0) {
        settled = true;
        resolve({ events: [], answered });
      }
    };

    signal.addEventListener('abort', () => {
      if (settled) return;
      settled = true;
      controller.abort();
      resolve({ events: [], answered });
    }, { once: true });
    for (const url of urls) {
      void queryWithReachability(
        (readSignal) => nostr.relay(url).query(filters, { signal: readSignal }),
        AbortSignal.any([signal, controller.signal]),
        3000,
      ).then(
        (read) => finish(read.data, read.relayReachable),
        () => finish([], false),
      );
    }
  });
}

/**
 * Extract write relay URLs from a NIP-65 (kind 10002) relay list event.
 * Write relays are where the author publishes their content.
 * Tags with no marker are both read+write; tags with "write" are write-only.
 */
function extractWriteRelays(event: NostrEvent): string[] {
  const relays = new Set<string>();
  for (const [name, url, marker] of event.tags) {
    if (name !== 'r' || marker === 'read' || !url) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'wss:') {
        relays.add(parsed.href);
      }
    } catch {
      // skip malformed URLs
    }
  }
  return [...relays];
}

/** A source read that records both its result and whether it actually answered. */
interface SourceRead {
  event: NostrEvent | null;
  answered: boolean;
}

/**
 * Resolve with the first source that produces an event, or once every source
 * has settled empty. Also reports whether at least one source answered, so a
 * read where every source timed out can be told apart from a genuine miss.
 * Used to race several event sources without waiting for the slowest one.
 */
function firstAnswer(sources: Promise<SourceRead>[]): Promise<SourceRead> {
  return new Promise((resolve) => {
    let remaining = sources.length;
    let settled = false;
    let answered = false;

    const done = (value: SourceRead) => {
      if (settled) return;
      answered = answered || value.answered;
      remaining -= 1;
      if (value.event) {
        settled = true;
        resolve({ event: value.event, answered: true });
        return;
      }
      if (remaining === 0) {
        settled = true;
        resolve({ event: null, answered });
      }
    };

    if (remaining === 0) {
      resolve({ event: null, answered: false });
      return;
    }
    for (const source of sources) {
      void source.then(done, () => done({ event: null, answered: false }));
    }
  });
}

/**
 * Last-resort: fetch the author's NIP-65 relay list and query their write relays
 * for the target event. Returns the event if found (or null) plus whether the
 * decisive read completed — an unanswered read must not be reported as a miss.
 */
async function queryAuthorRelays(
  nostr: QueryableNostr,
  authorPubkey: string,
  eventFilter: NostrFilter[],
  signal: AbortSignal,
): Promise<SourceRead> {
  try {
    // Fetch the author's NIP-65 relay list from our connected relays. A pooled
    // query can reject when one slow relay holds the batch open, so fall back to
    // the directory relays below.
    const relayListFilter: NostrFilter[] = [{ kinds: [10002], authors: [authorPubkey], limit: 1 }];
    const pooled = await queryWithReachability(
      (readSignal) => nostr.query(relayListFilter, { signal: readSignal }),
      signal,
      2000,
    ).catch(() => failedRead<NostrEvent>());

    let relayListEvents = pooled.data;
    let relayListAnswered = pooled.relayReachable;

    if (relayListEvents.length === 0) {
      const directory = await queryRelaySet(nostr, OUTBOX_DISCOVERY_RELAYS, relayListFilter, signal);
      relayListEvents = directory.events;
      relayListAnswered = relayListAnswered || directory.answered;
    }

    // No relay list answered and none answered with a list: nothing was read.
    if (relayListEvents.length === 0) {
      return { event: null, answered: relayListAnswered };
    }

    const latestRelayList = relayListEvents.reduce((latest, event) =>
      event.created_at > latest.created_at ? event : latest,
    );
    const writeRelays = extractWriteRelays(latestRelayList).slice(0, 5);
    // The author simply has no outbox relays — the directory read answered.
    if (writeRelays.length === 0) return { event: null, answered: relayListAnswered };

    // Query the author's write relays for the target event. Only these relays
    // can confirm the event is absent, so their reachability decides the read.
    const writeRead = await queryRelaySet(nostr, writeRelays, eventFilter, signal);
    return {
      event: writeRead.events.sort((a, b) => b.created_at - a.created_at)[0] ?? null,
      answered: writeRead.answered,
    };
  } catch {
    return { event: null, answered: false };
  }
}

/** Fetches a single Nostr event by its hex ID, optionally querying relay hints. */
export function useEvent(eventId: string | undefined, relays?: string[], authorHint?: string) {
  const { nostr } = useNostr();
  const { store } = useNostrStorage();

  return useQuery<NostrEvent | null>({
    queryKey: ['event', eventId ?? '', relays ?? [], authorHint ?? ''],
    queryFn: async ({ signal }) => {
      if (!eventId) return null;
      const filter: NostrFilter[] = [{ ids: [eventId], limit: 1 }];

      // 0. Cache-first: an event is immutable for a given id, so a local cache
      //    hit is authoritative — return it and skip the network entirely.
      const [cached] = await store.query(filter);
      if (cached) return cached;

      // Track whether ANY source actually answered. An event id is only known to
      // be absent once a relay has told us so; if nothing completed (relay
      // outage, timeout) callers must see an error, not "Event not found".
      let answered = false;

      // 1. Query the user's configured relays first (batched automatically).
      //    Batched results are mirrored into the cache by the AppPool.
      const pooled = await queryWithReachability(
        (readSignal) => nostr.query(filter, { signal: readSignal }),
        signal,
        5000,
      ).catch(() => failedRead<NostrEvent>());
      answered = answered || pooled.relayReachable;
      if (pooled.data.length > 0) return pooled.data[0];

      // 2. If not found and we have relay hints, try those relays directly
      if (relays && relays.length > 0) {
        const hints = await queryRelaySet(nostr, relays, filter, signal);
        answered = answered || hints.answered;
        if (hints.events.length > 0) {
          // group() bypasses the batcher's cache tap — persist explicitly.
          void store.event(hints.events[0]);
          return hints.events[0];
        }
      }

      // 3. Last resort: if we have the author's pubkey, fetch their NIP-65 relay
      //    list and try their write relays (where they publish content)
      if (authorHint) {
        const authorRead = await queryAuthorRelays(nostr, authorHint, filter, signal);
        answered = answered || authorRead.answered;
        if (authorRead.event) {
          void store.event(authorRead.event);
          return authorRead.event;
        }
      }

      // 4. Cold-start retry (see COLD_START_RETRY_DELAY_MS). A miss here is
      //    usually a stalled socket, not a deleted event.
      if (signal.aborted) return null;
      await new Promise((resolve) => setTimeout(resolve, COLD_START_RETRY_DELAY_MS));
      const retried = await queryWithReachability(
        (readSignal) => nostr.query(filter, { signal: readSignal }),
        signal,
        5000,
      ).catch(() => failedRead<NostrEvent>());
      answered = answered || retried.relayReachable;
      if (retried.data.length > 0) return retried.data[0];

      if (relays && relays.length > 0) {
        const hinted = await queryRelaySet(nostr, relays, filter, signal);
        answered = answered || hinted.answered;
        if (hinted.events.length > 0) {
          void store.event(hinted.events[0]);
          return hinted.events[0];
        }
      }

      // A cancelled read (unmount / key change) is not an outage: react-query
      // discards the result, so resolve quietly instead of reporting an error.
      if (signal.aborted) return null;

      if (!answered) {
        // Message is for logs only — the UI renders a generic retry state.
        throw new Error(`No relay answered while reading event ${eventId}`);
      }

      return null;
    },
    enabled: !!eventId,
    staleTime: 5 * 60 * 1000,
    // The queryFn already retries once for cold starts; a second layer of
    // retries on an outage would delay the retry UI by tens of seconds.
    retry: false,
  });
}

/** Coordinates for an addressable event (naddr). */
export interface AddrCoords {
  kind: number;
  pubkey: string;
  identifier: string;
}

/** Whether a kind is addressable (30000-39999) and thus identified by its d-tag. */
function isAddressableKind(kind: number): boolean {
  return kind >= 30000 && kind < 40000;
}

/** Fetches a single addressable Nostr event by kind + pubkey + d-tag, optionally querying relay hints. */
export function useAddrEvent(addr: AddrCoords | undefined, relays?: string[]) {
  const { nostr } = useNostr();
  const { store } = useNostrStorage();
  const { config } = useAppContext();
  // The relays the pooled query talks to, addressed directly: the pool resolves
  // as soon as the FIRST relay EOSEs (eoseTimeout: 300), which drops events that
  // only a slower relay holds — the usual cause of "Event not found" for tracks
  // and articles published outside the app's fastest relays.
  const readRelays = useMemo(
    () => getEffectiveRelays(config.relayMetadata, config.useAppRelays, config.useUserRelays)
      .relays.filter((r) => r.read)
      .map((r) => r.url),
    [config.relayMetadata, config.useAppRelays, config.useUserRelays],
  );

  // Seed from the local event store so a known addressable/replaceable event
  // renders immediately. Unlike fetch-by-id, an addr coordinate points at a
  // *replaceable* event, so the cached copy may be stale — the network query
  // below always runs and overwrites the seed when it resolves.
  useCacheFirstSeed<NostrEvent | null>({
    queryKey: addr ? ['addr-event', addr.kind, addr.pubkey, addr.identifier] : undefined,
    filter: addr
      ? isAddressableKind(addr.kind)
        ? { kinds: [addr.kind], authors: [addr.pubkey], '#d': [addr.identifier] }
        : { kinds: [addr.kind], authors: [addr.pubkey] }
      : { kinds: [], authors: [] },
    toData: (event) => event,
    getEvent: (data) => data ?? undefined,
  });

  return useQuery<NostrEvent | null>({
    queryKey: ['addr-event', addr?.kind ?? 0, addr?.pubkey ?? '', addr?.identifier ?? ''],
    queryFn: async ({ signal }) => {
      if (!addr) return null;
      // Only addressable events (30000-39999) use the d-tag for identification.
      // Everything else — legacy replaceable kinds (0, 3, etc.) and NIP-01
      // replaceable events (10000-19999) — is identified by kind+author alone.
      // Querying with `#d: [""]` against a non-addressable kind returns nothing,
      // because real replaceable events don't carry an empty `d` tag.
      const isAddressable = isAddressableKind(addr.kind);
      const baseFilter: NostrFilter = { kinds: [addr.kind], authors: [addr.pubkey], limit: 1 };
      if (isAddressable) {
        baseFilter['#d'] = [addr.identifier];
      }
      const filter: NostrFilter[] = [baseFilter];

      // The store query drops the `limit`, matching the addr-pointer shape.
      const cacheFilter: NostrFilter = isAddressable
        ? { kinds: [addr.kind], authors: [addr.pubkey], '#d': [addr.identifier] }
        : { kinds: [addr.kind], authors: [addr.pubkey] };

      // Whether ANY source answered. An addr is only known to be absent once a
      // relay has actually said so; a total read failure must surface as an
      // error instead of "not found".
      let answered = false;

      // For Zapstore kinds, try the canonical relay first for fastest results
      if (ZAPSTORE_KINDS.includes(addr.kind)) {
        const zapRead = await queryWithReachability(
          (readSignal) => nostr.relay(ZAPSTORE_RELAY).query(filter, { signal: readSignal }),
          signal,
          5000,
        ).catch(() => failedRead<NostrEvent>());
        answered = answered || zapRead.relayReachable;
        if (zapRead.data.length > 0) {
          void store.event(zapRead.data[0]);
          return zapRead.data[0];
        }
      }

      // 1. Race the cheap sources: the pooled query (batched + cached) and the
      //    configured read relays queried one by one (each waits for its own
      //    EOSE, so a slow relay can no longer be discarded by the pool's early
      //    resolution), plus any relay hints the naddr carried. Running them
      //    concurrently keeps the common case fast and stops a miss on the
      //    fastest relay from turning into two sequential fallback queries.
      // Relays can ignore filters or return stale/related events, so only accept
      // a result that really is the requested coordinate.
      const matching = (event: NostrEvent | null | undefined): NostrEvent | null => {
        if (!event) return null;
        if (event.kind !== addr.kind || event.pubkey !== addr.pubkey) return null;
        if (isAddressable && (event.tags.find(([n]) => n === 'd')?.[1] ?? '') !== addr.identifier) return null;
        return event;
      };

      const best = (events: NostrEvent[]) =>
        events.map(matching).find((e): e is NostrEvent => !!e) ?? null;

      const raceSources = (): Promise<SourceRead> => {
        const sources: Promise<SourceRead>[] = [
          queryWithReachability(
            (readSignal) => nostr.query(filter, { signal: readSignal }),
            signal,
            5000,
          ).then(
            (read) => ({ event: best(read.data), answered: read.relayReachable }),
            () => ({ event: null, answered: false }),
          ),
          queryRelaySet(nostr, readRelays, filter, signal).then(
            (read) => ({ event: best(read.events), answered: read.answered }),
            () => ({ event: null, answered: false }),
          ),
        ];
        if (relays && relays.length > 0) {
          sources.push(
            queryRelaySet(nostr, relays, filter, signal).then(
              (read) => ({ event: best(read.events), answered: read.answered }),
              () => ({ event: null, answered: false }),
            ),
          );
        }
        return firstAnswer(sources);
      };

      const resolve = async (): Promise<NostrEvent | null> => {
        const raced = await raceSources();
        answered = answered || raced.answered;
        if (raced.event) return raced.event;

        // 2. Last resort: fetch the author's NIP-65 relay list and try their
        //    write relays (naddr always includes the author pubkey)
        const authorRead = await queryAuthorRelays(nostr, addr.pubkey, filter, signal);
        answered = answered || authorRead.answered;
        return matching(authorRead.event);
      };

      let found = await resolve();

      // 3. Cold-start retry (see COLD_START_RETRY_DELAY_MS).
      if (!found) {
        await new Promise((done) => setTimeout(done, COLD_START_RETRY_DELAY_MS));
        found = await resolve();
      }

      if (found) {
        void store.event(found);
        return found;
      }

      // Relay miss — fall back to the locally cached copy (a replaceable miss
      // is almost always a transient relay hiccup, not an intentional delete).
      const [cached] = await store.query([cacheFilter]);
      if (cached) return cached;

      // A cancelled read (unmount / key change) is not an outage.
      if (signal.aborted) return null;

      if (!answered) {
        // Message is for logs only — the UI renders a generic retry state.
        throw new Error(`No relay answered while reading ${addr.kind}:${addr.pubkey}:${addr.identifier}`);
      }

      return null;
    },
    enabled: !!addr,
    staleTime: 5 * 60 * 1000,
    // The queryFn already retries once for cold starts; a second layer of
    // retries on an outage would delay the retry UI by tens of seconds.
    retry: false,
  });
}
