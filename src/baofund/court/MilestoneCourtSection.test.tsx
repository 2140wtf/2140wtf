import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

import { MilestoneCourtSection } from "./MilestoneCourtSection";
import type { DisputeStatusView } from "../lib/court/disputeStatus";

const state = vi.hoisted(() => ({
  options: undefined as unknown,
}));

const DISPUTE_ID = "d".repeat(64);
const ME = "b".repeat(64);
const OTHER = "c".repeat(64);

vi.mock("../auth/useAuth", () => ({
  useAuth: () => ({
    signer: {},
    pubkey: ME,
    seedIdentityHex: () => "",
  }),
}));

vi.mock("./useCourtDispute", () => ({
  useCourtDispute: () => ({
    disputeEventId: DISPUTE_ID,
    status: {
      dispute: {
        disputeId: DISPUTE_ID,
        author: ME,
        marketId: "escrow:fr_test::m1",
        escrowId: "fr_test",
        challengerPubkey: ME,
        respondentPubkey: OTHER,
        proposedOutcome: ME,
        originalOutcome: "refund",
        evidenceHashes: [],
        openedAt: 1_799_999_900,
        deadline: 1_800_100_000,
      },
      phases: [
        { phase: "dispute", startsAt: 1_799_999_900, endsAt: 1_800_000_100 },
        { phase: "opt-in", startsAt: 1_800_000_100, endsAt: 1_800_000_200 },
      ],
      activePhase: "dispute",
      canStillResolveInTime: true,
      terminal: { kind: "active" },
    } satisfies DisputeStatusView,
    now: 1_800_000_000,
    error: null,
  }),
}));

vi.mock("@/hooks/useCourtConfirmations", () => ({
  useCourtConfirmations: (options?: unknown) => {
    state.options = options;
    return {
      statuses: new Map([
        [
          DISPUTE_ID,
          {
            caseId: DISPUTE_ID,
            stage: "confirmed",
            confirmations: 3,
            threshold: 3,
            challenged: false,
            challengeCount: 0,
            proposalEventId: "e".repeat(64),
            proposalPublisher: "f".repeat(64),
            attributed: true,
            batchEventId: null,
            batchAttestationValid: false,
            verified: false,
            verifyReason: null,
            batchEpoch: null,
            batchCount: null,
            finalReason: null,
          },
        ],
      ]),
      statusForCase: vi.fn(),
      verifyBatchForCase: vi.fn(),
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    };
  },
}));

describe("MilestoneCourtSection", () => {
  it("wires observed confirmation progress into the dispute status card", () => {
    render(
      <MilestoneCourtSection
        escrowId="fr_test::m1"
        frId="fr_test"
        milestoneId="m1"
        contributorPubkey={ME}
        founderPubkey={OTHER}
        marketEventId={"a".repeat(64)}
        secondsSinceEscrowLock={0}
        courtGroupPubkey={"9".repeat(64)}
        viewerRole="donor"
      />,
    );

    const text = document.body.textContent ?? "";
    expect(text).toContain("Confirmations: confirmed");
    expect(text).toContain("3/3 jurors");
    expect(state.options).toMatchObject({ enabled: true });
  });
});
