/**
 * useCourtAuditAnchors - read the BAO Court audit HEAD ANCHOR for a network.
 *
 * The host keeps the authoritative kind-39009 audit chain in Postgres and
 * publishes it through the read-only audit-chain API (`/v1/court/audit-chain`).
 * On the relay it publishes one kind-31337 anchor per batch instead, tagged
 * `l=bao-court-audit-head`, `n=<network>`, `chain=<derived chain id>`. This hook
 * fetches that anchor from the MARKETS relay for the network (demo
 * `relay.bao.markets`, testnet `relay-testnet.bao.markets` - the fund relay does
 * not carry markets audit anchors), folds it with `foldAuditAnchors`, and hands
 * the panel a receipt.
 *
 * Deliberate properties:
 *   - ONE query, no subscription. An anchor moves a few times an hour; a REQ
 *     per mount plus a 60s stale window is cheaper than a socket, and the fold
 *     only ever needs the newest few events (`limit: 10`).
 *   - NO network I/O when no auditor key is pinned for the network: a response
 *     verified against an empty pin set would be a receipt from anyone, so the
 *     hook returns `configured: false` instead of asking.
 *   - An unreachable relay is an ERROR, not "no anchors published" - those are
 *     different claims and conflating them would be dishonest.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NRelay1 } from '@nostrify/nostrify';

import { baoNetworkEndpoints, type BaoNetworkId } from '@/lib/baoNetwork';
import { courtAuditAnchorSigners } from '@/baofund/lib/court/courtLaneConfig';
import {
  COURT_AUDIT_ANCHOR_KIND,
  COURT_AUDIT_ANCHOR_LABEL,
  emptyAuditAnchorView,
  foldAuditAnchors,
  type CourtAuditAnchorView,
} from '@/baofund/lib/court/courtAuditAnchor';

/** Relay timeout for the one-shot anchor query. */
export const COURT_AUDIT_ANCHOR_TIMEOUT_MS = 10_000;
/** Anchors move slowly; a minute of staleness costs nothing and saves relays. */
export const COURT_AUDIT_ANCHOR_STALE_MS = 60_000;
/** Newest anchors only - the fold picks the highest sequence. */
export const COURT_AUDIT_ANCHOR_LIMIT = 10;

export interface UseCourtAuditAnchorsResult {
  /** `configured: false` when no auditor key is pinned for this network. */
  readonly view: CourtAuditAnchorView;
  /** The markets relay the anchor was read from (for honest copy). */
  readonly relay: string;
  /** True while the first fetch is in flight (never true when unconfigured). */
  readonly isLoading: boolean;
  /** True when the relay could not be reached: NOT the same as "no anchor". */
  readonly isError: boolean;
}

export function useCourtAuditAnchors(network: BaoNetworkId): UseCourtAuditAnchorsResult {
  const relay = useMemo(() => baoNetworkEndpoints(network).relay, [network]);
  const signers = useMemo(() => courtAuditAnchorSigners(network), [network]);
  const configured = signers.length > 0;

  const query = useQuery<CourtAuditAnchorView>({
    queryKey: ['court-audit-head-anchor', network],
    queryFn: async () => {
      const conn = new NRelay1(relay);
      try {
        const events = await conn.query(
          [{ kinds: [COURT_AUDIT_ANCHOR_KIND], '#l': [COURT_AUDIT_ANCHOR_LABEL], limit: COURT_AUDIT_ANCHOR_LIMIT }],
          { signal: AbortSignal.timeout(COURT_AUDIT_ANCHOR_TIMEOUT_MS) },
        );
        return foldAuditAnchors(events, { network, allowedSigners: signers });
      } finally {
        // Best-effort: a failed close must not mask the fold result, and a
        // failed query has already thrown.
        await conn.close().catch(() => {});
      }
    },
    enabled: configured,
    staleTime: COURT_AUDIT_ANCHOR_STALE_MS,
    retry: false,
  });

  return {
    view: query.data ?? emptyAuditAnchorView(configured),
    relay,
    isLoading: configured && query.isLoading,
    isError: configured && query.isError,
  };
}
