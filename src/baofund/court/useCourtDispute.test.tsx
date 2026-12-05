/**
 * useCourtDispute relay-error lifecycle: an error set by a failed socket must
 * be cleared by a successful reconnection (or a delivered EVENT), otherwise a
 * recovered card keeps showing "relay error" forever.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

class FakeSocket {
  static OPEN = 1;
  static sockets: FakeSocket[] = [];
  readyState = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;
  sent: string[] = [];
  constructor() {
    FakeSocket.sockets.push(this);
  }
  send(raw: string) {
    this.sent.push(raw);
  }
  close() {
    this.readyState = 3;
  }
}

vi.mock("../lib/baoFundraising", () => ({
  baoRelayUrl: () => "wss://relay.test",
}));

import { useCourtDispute } from "./useCourtDispute";

beforeEach(() => {
  FakeSocket.sockets = [];
  vi.stubGlobal("WebSocket", FakeSocket);
});

describe("useCourtDispute error lifecycle", () => {
  it("clears a relay error on a successful reconnect", () => {
    const { result, unmount } = renderHook(() =>
      useCourtDispute({
        escrowId: "fr_1",
        partyAPubkey: "a".repeat(64),
        partyBPubkey: "b".repeat(64),
        courtGroupPubkey: "c".repeat(64),
      }),
    );

    const socket = FakeSocket.sockets[0];
    expect(socket).toBeTruthy();

    act(() => socket.onerror?.());
    expect(result.current.error).toBe("relay error");

    act(() => socket.onopen?.());
    expect(result.current.error).toBeNull();

    unmount();
  });

  it("clears a relay error when an EVENT is delivered", () => {
    const { result, unmount } = renderHook(() =>
      useCourtDispute({
        escrowId: "fr_1",
        partyAPubkey: "a".repeat(64),
        partyBPubkey: "b".repeat(64),
        courtGroupPubkey: "c".repeat(64),
      }),
    );

    const socket = FakeSocket.sockets[0];
    act(() => socket.onerror?.());
    expect(result.current.error).toBe("relay error");

    act(() => {
      socket.onmessage?.({
        data: JSON.stringify(["EVENT", "court-s1s2", {
          id: "e".repeat(64),
          pubkey: "a".repeat(64),
          kind: 39007,
          created_at: 1,
          tags: [],
          content: "",
          sig: "f".repeat(128),
        }]),
      });
    });
    expect(result.current.error).toBeNull();

    unmount();
  });
});
