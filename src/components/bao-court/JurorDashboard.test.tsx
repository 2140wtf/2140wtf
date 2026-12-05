import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { JurorDashboard } from "./JurorDashboard";
import { BAO_COURT_RELAY } from "@/lib/baoCourtRelays";

const state = vi.hoisted(() => ({
  disputes: [] as unknown[],
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  confirmationOptions: undefined as unknown,
}));

vi.mock("@/hooks/useBaoCourtDisputes", () => ({
  useBaoCourtDisputes: () => ({
    data: state.disputes,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: state.refetch,
  }),
}));

vi.mock("@/hooks/useCourtConfirmations", () => ({
  useCourtConfirmations: (options?: unknown) => {
    state.confirmationOptions = options;
    return {
      statuses: new Map(),
      statusForCase: vi.fn(),
      verifyBatchForCase: vi.fn(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ user: null }),
}));

vi.mock("@/hooks/useJurorBadges", () => ({
  useJurorBadges: () => [],
}));

vi.mock("@/hooks/useMySummons", () => ({
  useMySummons: () => ({
    summons: [],
    unseen: [],
    unreadCount: 0,
    ackedEventIds: [],
    pendingAckEventId: null,
    ackError: null,
    ackSummons: vi.fn(),
    markSeen: vi.fn(),
  }),
}));

vi.mock("@/hooks/useBaoCourtSelection", () => ({
  useBaoCourtSelection: () => ({
    selectedJurors: [],
    myJurorIdx: -1,
    isLoading: false,
    error: null,
  }),
}));

const settings = {
  categories: ["sports"],
  bondAmountSats: 10_000,
  demoMode: false,
  demoPace: "guided" as const,
  rail: "spark",
  realMode: false,
};

beforeEach(() => {
  state.disputes = [];
  state.isLoading = false;
  state.isError = false;
  state.refetch = vi.fn();
  state.confirmationOptions = undefined;
});

describe("JurorDashboard", () => {
  it("shows a fetch failure instead of claiming no disputes are open", () => {
    state.isError = true;
    render(<JurorDashboard settings={settings} onSettingsChange={() => {}} />);

    expect(screen.getByRole("alert").textContent).toMatch(/Could not load court disputes/);
    expect(screen.queryByText(/No disputes need a jury right now/)).toBeNull();
  });

  it("reads confirmation status from the same court relay that supplies the disputes", () => {
    render(<JurorDashboard settings={settings} onSettingsChange={() => {}} />);
    expect(state.confirmationOptions).toMatchObject({ relayUrl: BAO_COURT_RELAY });
  });
});
