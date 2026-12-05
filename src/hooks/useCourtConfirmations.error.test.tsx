/**
 * useCourtConfirmations error surface: a failed relay read must be exposed as
 * `isError` (with `refetch`), never silently presented as "no confirmation".
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

let queryCount = 0;
let shouldFail = true;

vi.mock("@nostrify/nostrify", () => {
  class MockNRelay1 {
    async query() {
      queryCount += 1;
      if (shouldFail) throw new Error("relay down");
      return [];
    }
    async *req() {
      // no live events
    }
    async close() {}
  }
  return { NRelay1: MockNRelay1 };
});

import { useCourtConfirmations } from "./useCourtConfirmations";

beforeEach(() => {
  queryCount = 0;
  shouldFail = true;
});

describe("useCourtConfirmations error state", () => {
  it("reports a failed read and clears it after a successful refetch", async () => {
    const { result } = renderHook(() =>
      useCourtConfirmations({ relayUrl: "wss://relay.test", enabled: true }),
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.statuses.size).toBe(0);

    shouldFail = false;
    await act(async () => result.current.refetch());

    await waitFor(() => expect(result.current.isError).toBe(false));
    expect(queryCount).toBe(2);
  });

  it("does not report an error when the read is disabled", () => {
    const { result } = renderHook(() =>
      useCourtConfirmations({ relayUrl: "wss://relay.test", enabled: false }),
    );
    expect(result.current.isError).toBe(false);
    expect(queryCount).toBe(0);
  });
});
