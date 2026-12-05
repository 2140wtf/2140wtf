import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { DemoCourtLobby } from "./DemoCourtLobby";
import type { SelectedJuror } from "@bao/court";

const state = vi.hoisted(() => ({
  userPubkey: "a".repeat(64),
  selected: [] as Array<{ nostrPubkey: string }>,
  members: [] as Array<{ pubkey: string; categories: string[]; joinedAt: number }>,
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({
    user: state.userPubkey ? { pubkey: state.userPubkey } : null,
  }),
}));

vi.mock("@/hooks/useDemoCourtRoom", () => ({
  useDemoCourtRoom: () => ({
    members: state.members,
    dispute: { disputeId: "d".repeat(64), proposedOutcome: "demo" },
    selectedJurors: state.selected as unknown as SelectedJuror[],
    seed: "seed",
    status: "formed",
    error: null,
    join: vi.fn(),
    leave: vi.fn(),
  }),
}));

const settings = {
  categories: ["sports"],
  bondAmountSats: 10_000,
  demoMode: true,
  demoPace: "guided" as const,
  rail: "spark",
  realMode: false,
};

describe("DemoCourtLobby juror numbering", () => {
  beforeEach(() => {
    state.userPubkey = "a".repeat(64);
    state.selected = [];
    state.members = [
      { pubkey: "b".repeat(64), categories: ["sports"], joinedAt: 1 },
      { pubkey: "c".repeat(64), categories: ["sports"], joinedAt: 2 },
    ];
  });

  it("never labels an unseated user as Juror #1", () => {
    const onSessionReady = vi.fn();
    render(<DemoCourtLobby settings={settings} onSessionReady={onSessionReady} />);

    expect(screen.getByText(/not seated on this jury/)).toBeTruthy();
    expect(screen.queryByText(/you're Juror #1/)).toBeNull();
    expect(onSessionReady).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "seed",
      -1,
    );
  });

  it("numbers a seated juror from their real roster position", () => {
    state.selected = [
      { nostrPubkey: "b".repeat(64) },
      { nostrPubkey: state.userPubkey },
    ];
    const onSessionReady = vi.fn();
    render(<DemoCourtLobby settings={settings} onSessionReady={onSessionReady} />);

    expect(screen.getByText(/you're Juror #2/)).toBeTruthy();
    expect(onSessionReady).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "seed",
      2,
    );
  });
});
