import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";

import { OpenDisputeModal } from "./OpenDisputeModal";

const sk = generateSecretKey();
const me = getPublicKey(sk);
const other = getPublicKey(generateSecretKey());

function props(overrides: Partial<React.ComponentProps<typeof OpenDisputeModal>> = {}) {
  return {
    escrowId: "fr_test::m1",
    partyAPubkey: me,
    partyBPubkey: other,
    marketEventId: "a".repeat(64),
    myPubkey: me,
    myRole: "donor" as const,
    secondsSinceEscrowLock: 0,
    existingDispute: null,
    signEvent: async (t: { kind: number; created_at: number; tags: string[][]; content: string }) =>
      finalizeEvent(t, sk),
    sendEvent: vi.fn(async () => {}),
    onPublished: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe("OpenDisputeModal", () => {
  it("keeps the modal open and shows the relay error when publishing is rejected", async () => {
    const onPublished = vi.fn();
    const sendEvent = vi.fn(async () => {
      throw new Error("relay rejected event");
    });
    render(<OpenDisputeModal {...props({ onPublished, sendEvent })} />);

    fireEvent.click(screen.getByLabelText(/Contributor \(donor\)/));
    fireEvent.click(screen.getByRole("button", { name: "Publish dispute" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("relay rejected event"),
    );
    // "Published" is only claimed after the relay accepted the EVENT.
    expect(onPublished).not.toHaveBeenCalled();
    expect(screen.getByText("Open a court dispute")).toBeTruthy();
  });

  it("closes only after sendEvent resolves", async () => {
    const onPublished = vi.fn();
    render(<OpenDisputeModal {...props({ onPublished })} />);

    fireEvent.click(screen.getByLabelText(/Contributor \(donor\)/));
    fireEvent.click(screen.getByRole("button", { name: "Publish dispute" }));

    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
  });
});
