import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NRelay1, type NostrEvent, type NostrFilter } from "@nostrify/nostrify";

import { isNostrId } from "@/lib/nostrId";
import { isVerifiedEvent } from "@/lib/nostrEvents";
import { sanitizeDisplayText } from "@/lib/displayText";
import { disputeAuthorIsChallenger } from "@/baofund/lib/court/disputeAuthorship";
import {
  BAO_COURT_DISPUTE_KIND,
  type DisputeCase,
} from "@bao/court";

const RELAY = "wss://relay.bao.markets";
const QUERY_LIMIT = 500;
const QUERY_TIMEOUT_MS = 15_000;
const LIVE_BATCH_MS = 1_000;
/**
 * Ingest bounds (security round 36). `limit` is a relay HINT, not a
 * guarantee: a hostile relay can answer a 500-event query with 100k events,
 * each carrying a multi-megabyte content/tag. Parsing runs `sanitizeDisplayText`
 * over the outcome fields and keeps one object per dispute id, so without
 * these caps the dashboard could be made to allocate/scan gigabytes on mount.
 * Real dispute events are tiny.
 */
const MAX_EVENT_CONTENT_CHARS = 65_536;
const MAX_EVENT_TAGS = 256;
const MAX_EVENT_TAG_VALUE_CHARS = 8_192;
/** Most disputes retained in the list (newest win). */
export const MAX_DISPUTES = 500;
/**
 * Most relay events parsed per query response. Anything beyond this is not
 * parsed at all (a hostile relay cannot make the client scan unbounded input);
 * the trade-off is bounded suppression the relay could cause anyway by simply
 * returning nothing.
 */
const MAX_SCANNED_EVENTS = 2_000;

export function sanitizeSingleLine(text: string, maxLength = 200): string {
  // Round 35: delegate to the shared display guard so bidi overrides and
  // zero-width characters are stripped too — a hostile dispute event must not
  // be able to reorder or disguise the outcome string in a status row.
  return sanitizeDisplayText(text, { maxChars: maxLength });
}

export interface BaoCourtDispute extends DisputeCase {
  readonly createdAt: number;
  readonly deadline: number;
  readonly rawEvent: NostrEvent;
  readonly status: 'open' | 'closed';
}

export function parseBaoCourtDispute(event: NostrEvent): BaoCourtDispute | null {
  if (event.kind !== BAO_COURT_DISPUTE_KIND) return null;
  // Ingest size caps (round 36): reject, never truncate, so a hostile relay
  // cannot park megabytes in the list or make two events collide on a
  // truncated value. Checked BEFORE signature verification / JSON parsing.
  if (typeof event.content === "string" && event.content.length > MAX_EVENT_CONTENT_CHARS) {
    return null;
  }
  if (!Array.isArray(event.tags) || event.tags.length > MAX_EVENT_TAGS) return null;
  for (const tag of event.tags) {
    if (!Array.isArray(tag)) return null;
    for (const value of tag) {
      if (typeof value === "string" && value.length > MAX_EVENT_TAG_VALUE_CHARS) return null;
    }
  }

  try {
    if (!isVerifiedEvent(event)) return null;
  } catch {
    return null;
  }
  // The escrow fold requires the author to be a party to the escrow. The
  // public discovery list has no escrow record, but it must not present a
  // third party's claim about someone else's escrow: require the signer to be
  // the `challenger` the event names (the relationship the builder writes).
  if (!disputeAuthorIsChallenger(event)) return null;

  const tags = event.tags ?? [];
  const getTag = (name: string): string | undefined =>
    tags.find((t) => t[0] === name)?.[1];

  let content: Record<string, unknown> = {};
  try {
    if (event.content) {
      content = JSON.parse(event.content) as Record<string, unknown>;
    }
  } catch {
    return null;
  }

  const disputeIdRaw = getTag("dispute") ?? String(content.disputeId ?? event.id);
  const disputeId = isNostrId(disputeIdRaw) ? disputeIdRaw : event.id;
  const marketId = getTag("market") ?? String(content.marketId ?? '');
  const marketEventIdRaw = getTag("e") ?? String(content.marketEventId ?? '');
  const marketEventId = isNostrId(marketEventIdRaw) ? marketEventIdRaw : '';
  const originalOutcome = sanitizeSingleLine(
    String(getTag("original") ?? content.originalOutcome ?? ""),
    100,
  );
  const proposedOutcome = sanitizeSingleLine(
    String(getTag("proposed") ?? content.proposedOutcome ?? ""),
    100,
  );
  if (!proposedOutcome) return null;
  if (!isNostrId(event.pubkey)) return null;

  const challengerPubkey = event.pubkey.toLowerCase();
  const respondentPubkey =
    getTag("respondent") ??
    String(content.respondentPubkey ?? "");

  const evidenceHashes = tags
    .filter((t) => t[0] === "evidence")
    .map((t) => t[1])
    .filter((h): h is string => typeof h === "string" && /^[0-9a-fA-F]{64}$/.test(h));

  const rawDeadline = getTag("deadline") ?? content.disputeDeadline;
  const deadline =
    typeof rawDeadline === "string" ? Number.parseInt(rawDeadline, 10) : Number(rawDeadline ?? 0);

  return {
    disputeId,
    marketId,
    marketEventId,
    challengerPubkey,
    respondentPubkey,
    evidenceHashes,
    proposedOutcome,
    originalOutcome,
    createdAt: event.created_at,
    deadline,
    rawEvent: event,
    // Derived at READ time, not parse time: the parsed object is cached for
    // minutes, so a stored status would keep a past-deadline dispute "open"
    // (green badge, "Review & vote") long after it closed.
    get status(): BaoCourtDispute["status"] {
      return deadline > 0 && Math.floor(Date.now() / 1000) > deadline ? "closed" : "open";
    },
  };
}

function getDisputesQueryKey() {
  return ["bao-court-disputes"];
}

export function useBaoCourtDisputes() {
  const queryClient = useQueryClient();

  const query = useQuery<BaoCourtDispute[]>({
    queryKey: getDisputesQueryKey(),
    queryFn: async ({ signal }) => {
      const relay = new NRelay1(RELAY);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);

      if (signal) {
        signal.addEventListener("abort", () => controller.abort(), { once: true });
      }

      try {
        const filter: NostrFilter = {
          kinds: [BAO_COURT_DISPUTE_KIND],
          limit: QUERY_LIMIT,
        };
        const events = await relay.query([filter], { signal: controller.signal });

        const deduped: NostrEvent[] = [];
        const seenIds = new Set<string>();
        for (const event of events) {
          if (deduped.length >= MAX_SCANNED_EVENTS) break;
          if (seenIds.has(event.id)) continue;
          seenIds.add(event.id);
          deduped.push(event);
        }

        const seen = new Map<string, BaoCourtDispute>();
        for (const event of deduped) {
          const parsed = parseBaoCourtDispute(event);
          if (!parsed) continue;
          const existing = seen.get(parsed.disputeId);
          if (!existing || parsed.createdAt > existing.createdAt) {
            seen.set(parsed.disputeId, parsed);
          }
        }

        return Array.from(seen.values())
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, MAX_DISPUTES);
      } finally {
        clearTimeout(timeoutId);
        relay.close().catch(() => {});
      }
    },
    staleTime: 2 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
    refetchOnMount: "always",
  });

  // Live subscription for new dispute events.
  useEffect(() => {
    const relay = new NRelay1(RELAY);
    const controller = new AbortController();

    const since = Math.floor(Date.now() / 1000);
    const filter: NostrFilter = {
      kinds: [BAO_COURT_DISPUTE_KIND],
      limit: QUERY_LIMIT,
      since,
    };

    const pending: NostrEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    function flush() {
      flushTimer = null;
      if (pending.length === 0 || controller.signal.aborted) return;

      const events = pending.splice(0, pending.length);
      const queryKey = getDisputesQueryKey();

      queryClient.setQueryData<BaoCourtDispute[]>(queryKey, (old = []) => {
        const seenEventIds = new Set<string>();
        const byDispute = new Map<string, BaoCourtDispute>();
        for (const d of old) byDispute.set(d.disputeId, d);

        let changed = false;
        for (const event of events) {
          if (seenEventIds.has(event.id)) continue;
          seenEventIds.add(event.id);
          if (old.some((d) => d.rawEvent.id === event.id)) continue;

          const parsed = parseBaoCourtDispute(event);
          if (!parsed) continue;

          const existing = byDispute.get(parsed.disputeId);
          if (existing && existing.createdAt >= parsed.createdAt) continue;

          byDispute.set(parsed.disputeId, parsed);
          changed = true;
        }

        if (!changed) return old;
        return Array.from(byDispute.values())
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, MAX_DISPUTES);
      });
    }

    function scheduleFlush() {
      if (flushTimer == null && !controller.signal.aborted) {
        flushTimer = setTimeout(flush, LIVE_BATCH_MS);
      }
    }

    (async () => {
      try {
        for await (const msg of relay.req([filter], { signal: controller.signal })) {
          if (controller.signal.aborted) break;
          if (msg[0] !== "EVENT") continue;

          pending.push(msg[2]);
          scheduleFlush();
        }
      } catch {
        // Subscription errors are best-effort.
      } finally {
        if (flushTimer) clearTimeout(flushTimer);
        relay.close().catch(() => {});
      }
    })();

    return () => {
      controller.abort();
      if (flushTimer) clearTimeout(flushTimer);
      relay.close().catch(() => {});
    };
  }, [queryClient]);

  return query;
}

