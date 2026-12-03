/**
 * courtLaneConfig - the OPTIONAL wiring for the v0.18.1 escalation lane and the
 * signed court audit chain on the 2140 court surface.
 *
 * ## STOPGAP, NOT THE CONTRACT
 *
 * These env vars are a bridge so this client can be exercised before the host
 * wire contract exists. They are NOT the protocol:
 *
 *   - the escalation-request EVENT KIND is a host choice. The engine ships no
 *     constant on purpose (`courtEscalationRequest.ts` takes `expectedKind` as an
 *     argument to `escalationRequestBindingFromSignedEvent`), so the real number
 *     must come from the BAO Court host / an ADR and be consumed by BOTH clients
 *     (bao.markets is the publisher, 2140 is a reader);
 *   - the per-case POLICY (`requireRoundBond`, `maxLadderRounds`,
 *     `hostEscalation`, `confirmQuorum`) lives inside
 *     `CourtConfirmationMachineState` and is published by nobody today. It must
 *     arrive as a host-published, signed case declaration - not as an env var and
 *     not as a client-side guess. Until then every policy field renders as
 *     "not declared";
 *   - the AUDIT CHAIN ID is host-chosen (the engine asserts 32-byte hex, it does
 *     not derive it), and the auditor key is not necessarily the court group key.
 *
 * No policy tags and no event kind are invented here. Unset or malformed means
 * "not configured", and the UI says that instead of guessing. Fail-closed on
 * purpose: a partially valid CSV keeps only its valid entries, and a bad kind
 * disables the subscription rather than widening it.
 */

const HEX_32 = /^[0-9a-f]{64}$/;
const POSITIVE_INT = /^[1-9]\d*$/;

/** Read an env var as a trimmed string, or null when absent/blank. */
function envText(name: string): string | null {
  const raw = import.meta.env[name] as unknown;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The host's escalation-request event kind, or null when this build has no
 * contract for it.
 *
 * A kind of 0 is refused: Nostr kinds are non-negative integers, but an
 * escalation request signed for kind 0 is another claim (the kind is inside the
 * id), and `escalationRequestBindingFromSignedEvent` refuses `kind < 0` too. We
 * require a POSITIVE safe integer so a typo cannot subscribe to metadata.
 */
export function courtEscalationKind(): number | null {
  const raw = envText('VITE_FUND_COURT_ESCALATION_KIND');
  if (raw === null || !POSITIVE_INT.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * The pubkeys allowed to sign the court audit chain (kind 39009).
 *
 * Comma-separated 64-hex; case-insensitive input, lowercase output, duplicates
 * collapsed, invalid entries dropped (a bad entry must not disable the good
 * ones, and must never widen the set). Empty means "no audit trust anchor in
 * this build" - the panel then does not subscribe to 39009 at all, because a
 * chain verified against an unpinned signer set is a chain anyone can mint.
 */
export function courtAuditSigners(): readonly string[] {
  const raw = import.meta.env.VITE_FUND_COURT_AUDIT_PUBKEYS as unknown;
  if (typeof raw !== 'string') return [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const candidate = part.trim().toLowerCase();
    if (HEX_32.test(candidate)) seen.add(candidate);
  }
  return [...seen];
}

/**
 * The expected audit chain id, or undefined when the build does not pin one.
 *
 * Undefined is a legitimate state: `verifyCourtAuditChain` then takes the chain
 * id from the first observed entry (self-consistency), while the signer pin is
 * what stops a stranger's well-formed chain from counting. Pinning the id is
 * still stronger - it also refuses a replay of a different deployment's chain.
 *
 * Once the BAO Court host / ADR names a chain id, this build MUST set it: the
 * fingerprint comes from the host, never from a client-side derivation. Until
 * then the UI reports "not configured" rather than presenting an unpinned id as
 * the canonical one.
 */
export function courtAuditChainId(): string | undefined {
  const raw = envText('VITE_FUND_COURT_AUDIT_CHAIN_ID');
  if (raw === null) return undefined;
  const lower = raw.toLowerCase();
  return HEX_32.test(lower) ? lower : undefined;
}
