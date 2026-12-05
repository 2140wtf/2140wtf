/**
 * disputeAuthorship - the authorship gate shared by PUBLIC kind-38025
 * discovery lists (the juror dashboard and the Court panel's open-dispute
 * list).
 *
 * The escrow fold (`disputeStatus.parseDisputeEvent`) requires the event's
 * author to be one of the two escrow parties AND the `challenger` tag to name
 * one of those parties. A public discovery list has no escrow record, so it
 * cannot re-run that check; what it CAN enforce from the signed event alone is
 * the relationship the protocol builder encodes: the publisher is the
 * challenger it names. An event that names a different challenger is a
 * third-party claim about someone else's escrow and is excluded here rather
 * than presented as an open dispute.
 *
 * This is deliberately not a substitute for the fold: the settlement path still
 * verifies escrow membership and the verdict against the real party set.
 */
const HEX_64 = /^[0-9a-f]{64}$/i;

export interface DisputeAuthorshipEvent {
  readonly pubkey: string;
  readonly tags: readonly string[][];
}

/**
 * True only when the event is signed by the `challenger` pubkey it declares.
 * Missing, malformed, or different challenger tags fail closed.
 */
export function disputeAuthorIsChallenger(event: DisputeAuthorshipEvent): boolean {
  if (typeof event.pubkey !== 'string' || !HEX_64.test(event.pubkey)) return false;
  const challenger = event.tags?.find((tag) => tag[0] === 'challenger')?.[1];
  if (typeof challenger !== 'string' || !HEX_64.test(challenger)) return false;
  return challenger.toLowerCase() === event.pubkey.toLowerCase();
}
