/**
 * useBaoCourtSelection cache-key regression: the query key must include every
 * input that can change the roster (dispute, coordinator allowlist, relay).
 * Before this, a changed allowlist or relay reused the previous cache entry.
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { BAO_COURT_RELAY } from "@/lib/baoCourtRelays";

const relayCalls = vi.hoisted(() => ({ urls: [] as string[], queries: 0 }));

vi.mock("@nostrify/nostrify", () => {
  class MockNRelay1 {
    constructor(url: string) {
      relayCalls.urls.push(url);
    }
    async query() {
      relayCalls.queries += 1;
      return [];
    }
    async close() {}
  }
  return { NRelay1: MockNRelay1 };
});

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ user: null }),
}));

import { useBaoCourtSelection } from "./useBaoCourtSelection";

const DISPUTE = "d".repeat(64);
const COORD_A = "a".repeat(64);
const COORD_B = "b".repeat(64);
const RELAY_ONE = "wss://relay-one.test";
const RELAY_TWO = "wss://relay-two.test";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useBaoCourtSelection query key", () => {
  it("re-reads when the coordinator allowlist or relay changes", async () => {
    relayCalls.urls = [];
    relayCalls.queries = 0;

    const { result, rerender } = renderHook(
      ({ coordinators, relay }: { coordinators: string[]; relay: string }) =>
        useBaoCourtSelection(DISPUTE, coordinators, relay),
      {
        wrapper,
        initialProps: { coordinators: [COORD_A], relay: RELAY_ONE },
      },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(relayCalls.urls).toEqual([RELAY_ONE]);

    // Same relay, different coordinator allowlist: must not reuse the cache.
    rerender({ coordinators: [COORD_B], relay: RELAY_ONE });
    await waitFor(() => expect(relayCalls.queries).toBe(2));
    expect(relayCalls.urls).toEqual([RELAY_ONE, RELAY_ONE]);

    // Same coordinator, different relay: must re-read the new relay.
    rerender({ coordinators: [COORD_B], relay: RELAY_TWO });
    await waitFor(() => expect(relayCalls.queries).toBe(3));
    expect(relayCalls.urls).toEqual([RELAY_ONE, RELAY_ONE, RELAY_TWO]);
  });

  it("defaults to the court relay the disputes are read from", async () => {
    relayCalls.urls = [];
    relayCalls.queries = 0;

    const { result } = renderHook(
      () => useBaoCourtSelection(DISPUTE, [COORD_A]),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(relayCalls.urls).toEqual([BAO_COURT_RELAY]);
  });
});
