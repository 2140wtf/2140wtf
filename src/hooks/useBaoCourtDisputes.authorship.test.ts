/**
 * Discovery authorship gate: a public kind-38025 row must be signed by the
 * `challenger` it names. Without this, any key could file an "open dispute"
 * about someone else's escrow (the fold already rejects non-party authors when
 * it has the escrow party set).
 */
import { describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";
import type { NostrEvent } from "@nostrify/nostrify";

import { parseBaoCourtDispute } from "./useBaoCourtDisputes";
import { BAO_COURT_DISPUTE_KIND } from "@bao/court";

function event(opts: {
  sk: Uint8Array;
  challenger?: string;
  market?: string;
}): NostrEvent {
  const tags: string[][] = [["market", opts.market ?? "escrow-1"]];
  if (opts.challenger !== undefined) tags.push(["challenger", opts.challenger]);
  return finalizeEvent(
    {
      kind: BAO_COURT_DISPUTE_KIND,
      created_at: 1_700_000_000,
      tags,
      content: JSON.stringify({ proposedOutcome: "pay", marketId: "escrow-1" }),
    },
    opts.sk,
  ) as unknown as NostrEvent;
}

describe("useBaoCourtDisputes authorship", () => {
  it("accepts a dispute whose author is the challenger it names", () => {
    const sk = generateSecretKey();
    const parsed = parseBaoCourtDispute(event({ sk, challenger: getPublicKey(sk) }));
    expect(parsed).not.toBeNull();
    expect(parsed!.challengerPubkey).toBe(getPublicKey(sk).toLowerCase());
  });

  it("excludes a third party filing on another challenger's behalf", () => {
    const author = generateSecretKey();
    const otherParty = getPublicKey(generateSecretKey());
    const parsed = parseBaoCourtDispute(event({ sk: author, challenger: otherParty }));
    expect(parsed).toBeNull();
  });

  it("excludes a dispute that names no challenger", () => {
    const parsed = parseBaoCourtDispute(event({ sk: generateSecretKey() }));
    expect(parsed).toBeNull();
  });

  it("excludes a malformed challenger tag", () => {
    const parsed = parseBaoCourtDispute(
      event({ sk: generateSecretKey(), challenger: "not-hex" }),
    );
    expect(parsed).toBeNull();
  });
});
