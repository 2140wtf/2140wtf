import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NRelay1, type NostrEvent, type NostrFilter } from "@nostrify/nostrify";

import { parseBaoMarket, type BaoMarket, BAO_MARKET_KIND } from "@/lib/baoMarketParser";
import { apiMarketToBaoMarket, baoApiFetchAll, fetchBaoMarketCategories, type ApiMarket } from "@/lib/baoMarketApi";
import { baoMarketNetwork, baoMarketsRelay } from "@/lib/baoRelayMarkets";

const QUERY_LIMIT = 500;
const QUERY_TIMEOUT_MS = 15_000;
const LIVE_BATCH_MS = 1_000;
/** The API caps `limit` at 200 and paginates via `offset`/`has_more`. */
const API_PAGE_LIMIT = 200;
const API_MAX_PAGES = 5;

async function fetchApiMarkets(category: string, status: 'active' | 'all', signal: AbortSignal): Promise<{ markets: BaoMarket[]; apiUnavailable: boolean }> {
  const byId = new Map<string, BaoMarket>();
  let sawFailure = false;

  for (let page = 0; page < API_MAX_PAGES; page++) {
    const params = new URLSearchParams({
      limit: String(API_PAGE_LIMIT),
      offset: String(page * API_PAGE_LIMIT),
    });
    if (category !== "all") {
      params.set("category", category);
    }
    if (status === "active") {
      params.set("status", "active");
    }

    // Primary (local dev API) and public API hold different rows — merge both.
    // Primary wins on id conflicts (it's the DB a developer is actively testing).
    let responses: Response[] = [];
    try {
      responses = await baoApiFetchAll(`/markets?${params.toString()}`, signal);
    } catch {
      sawFailure = true;
      break;
    }
    if (responses.length === 0) {
      sawFailure = true;
      break;
    }

    let hasMore = false;
    for (const res of responses) {
      if (!res.ok) {
        // A 5xx page (e.g. the public API's DB pool saturation) must not
        // blank out markets we already collected from earlier pages.
        sawFailure = true;
        continue;
      }
      try {
        const json = (await res.json()) as {
          data?: ApiMarket[];
          pagination?: { has_more?: boolean };
        };
        for (const m of json.data ?? []) {
          if (!byId.has(m.id)) byId.set(m.id, apiMarketToBaoMarket(m));
        }
        hasMore = hasMore || json.pagination?.has_more === true;
      } catch {
        sawFailure = true;
      }
    }
    if (!hasMore) break;
  }

  const markets = Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
  // Entire API unreachable (network error or every page 5xx): surface it so
  // callers can degrade honestly instead of pretending the catalog is empty.
  return { markets, apiUnavailable: sawFailure && markets.length === 0 };
}

function isMarketActive(market: BaoMarket, now: number): boolean {
  return market.state === 'active' && (market.endTime <= 0 || market.endTime >= now);
}

async function fetchRelayMarkets(category: string, status: 'active' | 'all', signal?: AbortSignal): Promise<BaoMarket[]> {
  const relay = new NRelay1(baoMarketsRelay());
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);

  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", () => controller.abort(), { once: true });

  const filter: NostrFilter = {
    kinds: [BAO_MARKET_KIND],
    "#n": [baoMarketNetwork()],
    limit: QUERY_LIMIT,
  };
  if (category !== "all") {
    filter["#category"] = [category];
  }

  try {
    const events = await relay.query([filter], { signal: controller.signal });

    const dedupedEvents: typeof events = [];
    const seenIds = new Set<string>();
    for (const event of events) {
      if (seenIds.has(event.id)) continue;
      seenIds.add(event.id);
      dedupedEvents.push(event);
    }

    const seen = new Map<string, BaoMarket>();
    const now = Math.floor(Date.now() / 1000);
    for (const event of dedupedEvents) {
      const parsed = parseBaoMarket(event);
      if (!parsed) continue;
      if (status === 'active' && !isMarketActive(parsed, now)) continue;
      const key = `${parsed.creatorPubkey}:${parsed.marketId}`;
      const existing = seen.get(key);
      if (!existing || parsed.createdAt > existing.createdAt) {
        seen.set(key, parsed);
      }
    }

    return Array.from(seen.values()).sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    clearTimeout(timeoutId);
    relay.close().catch(() => {});
  }
}

export type BaoMarketSource = "api" | "relay" | "both";

function getQueryKey(category: string, status: 'active' | 'all', source: BaoMarketSource) {
  return ["bao-prediction-markets", category, status, source, baoMarketNetwork()];
}

export function useBaoPredictionMarkets(category: string = "all", status: 'active' | 'all' = "active", source: BaoMarketSource = "api") {
  const queryClient = useQueryClient();

  const query = useQuery<{ markets: BaoMarket[]; apiUnavailable: boolean }>({
    queryKey: getQueryKey(category, status, source),
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);

      if (signal) {
        if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", () => controller.abort(), { once: true });
      }

      try {
        if (source === "relay") {
          // Relay-only source: definitions only, no API involvement.
          const relayMarkets = await fetchRelayMarkets(category, status, signal);
          return { markets: relayMarkets, apiUnavailable: false };
        }

        try {
          const { markets: apiMarkets, apiUnavailable } = await fetchApiMarkets(category, status, controller.signal);
          if (apiMarkets.length > 0 || source === "api") {
            return { markets: apiMarkets, apiUnavailable };
          }
          if (!apiUnavailable) {
            // API reachable but genuinely has no markets in this view.
            return { markets: [], apiUnavailable: false };
          }
        } catch (error) {
          console.warn("[useBaoPredictionMarkets] API fetch failed, falling back to relay:", error);
          if (source === "api") return { markets: [], apiUnavailable: true };
        }

        // both: API empty/unreachable -> relay definitions as fallback.
        // fetchRelayMarkets owns its timeout; don't pass the API-phase
        // controller, which may already be aborted.
        const relayMarkets = await fetchRelayMarkets(category, status, signal);
        return { markets: relayMarkets, apiUnavailable: true };
      } finally {
        clearTimeout(timeoutId);
      }
    },
    staleTime: 30 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnMount: "always",
    // Odds and volume move; refresh the visible page like the sidebar widget.
    // Background tabs stay quiet.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  // Live subscription: keep a persistent REQ open so new/updated markets flow in.
  // Batch incoming events to avoid re-rendering the grid on every single event.
  // Read the network once per effect run: a Back/Forward `?network=` change must
  // reconnect and stop writing the old relay's events into the new query key.
  const network = baoMarketNetwork();
  useEffect(() => {
    if (source === "api") return;
    const relay = new NRelay1(baoMarketsRelay());
    const controller = new AbortController();

    const since = Math.floor(Date.now() / 1000);
    const filter: NostrFilter = {
      kinds: [BAO_MARKET_KIND],
      "#n": [network],
      limit: QUERY_LIMIT,
      since,
    };
    if (category !== "all") {
      filter["#category"] = [category];
    }

    const pending: NostrEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    function flush() {
      flushTimer = null;
      if (pending.length === 0 || controller.signal.aborted) return;

      // Read the clock per flush: a long-lived subscription used to compare
      // against the mount time and kept ended markets in the active list.
      const now = Math.floor(Date.now() / 1000);
      const events = pending.splice(0, pending.length);
      const queryKey = getQueryKey(category, status, source);

      // The query data is an envelope, not a bare array. Writing an array here
      // made `data?.markets` undefined and silently blanked the grid whenever
      // a live market event arrived in Relay/Both source modes.
      queryClient.setQueryData<{ markets: BaoMarket[]; apiUnavailable: boolean }>(
        queryKey,
        (old) => {
          const previous = old ?? { markets: [], apiUnavailable: false };
          const seenEventIds = new Set<string>();
          const byMarket = new Map<string, BaoMarket>();
          for (const m of previous.markets) byMarket.set(`${m.creatorPubkey}:${m.marketId}`, m);

          let changed = false;
          for (const event of events) {
            if (seenEventIds.has(event.id)) continue;
            seenEventIds.add(event.id);
            if (previous.markets.some((m) => m.rawEvent.id === event.id)) continue;

            const parsed = parseBaoMarket(event);
            if (!parsed) continue;
            if (status === 'active' && !isMarketActive(parsed, now)) continue;

            const key = `${parsed.creatorPubkey}:${parsed.marketId}`;
            const existing = byMarket.get(key);
            if (existing && existing.createdAt >= parsed.createdAt) continue;

            byMarket.set(key, parsed);
            changed = true;
          }

          if (!changed) return old;

          return {
            ...previous,
            markets: Array.from(byMarket.values()).sort((a, b) => b.createdAt - a.createdAt),
          };
        },
      );
    }

    function scheduleFlush() {
      if (flushTimer == null && !controller.signal.aborted) {
        flushTimer = setTimeout(flush, LIVE_BATCH_MS);
      }
    }

    (async () => {
      try {
        for await (const msg of relay.req([filter], { signal: controller.signal })) {
          if (controller.signal.aborted) break;
          if (msg[0] !== "EVENT") continue;

          pending.push(msg[2]);
          scheduleFlush();
        }
      } catch {
        // Subscription errors are best-effort; the initial query still serves data.
      } finally {
        if (flushTimer) clearTimeout(flushTimer);
        relay.close().catch(() => {});
      }
    })();

    return () => {
      controller.abort();
      if (flushTimer) clearTimeout(flushTimer);
      relay.close().catch(() => {});
    };
  }, [category, status, source, network, queryClient]);

  const { data, ...rest } = query;
  return {
    ...rest,
    markets: data?.markets ?? [],
    apiUnavailable: data?.apiUnavailable ?? false,
  };
}

/**
 * The API's market category catalog (slugs + active counts), for the category
 * picker. Merges the local dev API and the public API; public counts win.
 */
export function useBaoMarketCategories() {
  return useQuery({
    queryKey: ["bao-market-categories", baoMarketNetwork()],
    queryFn: ({ signal }) => fetchBaoMarketCategories(signal),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
}
