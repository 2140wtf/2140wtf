import { type NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  AUCTION_BID_KIND,
  auctionAddress,
  dedupeAuctionListings,
  parseAuctionBid,
  summarizeBids,
  type AuctionBid,
  type AuctionListing,
  type AuctionBidState,
} from '@/lib/cashu/auction';
import { NIP99_CLASSIFIED_KIND } from '@/lib/nip99';
import { queryWithReachability } from '@/lib/relayQuery';

const QUERY_LIMIT = 200;
const LOOKBACK_DAYS = 90;
const TIMEOUT_MS = 10_000;

/**
 * List active auction listings (kind 30402 with the `auction` tag) from the
 * app's relay pool. Deduplicated per NIP-33 address, sorted by close time.
 */
export function useAuctions() {
  const { nostr } = useNostr();

  const { data, isLoading, isSuccess, error, refetch } = useQuery<{
    events: NostrEvent[];
    relayReachable: boolean;
  }>({
    queryKey: ['cashu-auctions', 'list'],
    queryFn: async ({ signal }) => {
      const since = Math.floor(Date.now() / 1000) - 86400 * LOOKBACK_DAYS;
      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [
              {
                kinds: [NIP99_CLASSIFIED_KIND],
                '#t': ['auction'],
                since,
                limit: QUERY_LIMIT,
              },
            ],
            { signal: readSignal },
          ),
        signal,
        TIMEOUT_MS,
      );
      // Structural filter + dedupe happens in the memo below; return raw.
      return { events: read.data.sort((a, b) => b.created_at - a.created_at), relayReachable: read.relayReachable };
    },
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    // A relay read that times out costs TIMEOUT_MS; one retry keeps the
    // loading state bounded instead of stacking four 10s attempts.
    retry: 1,
  });

  const rawEvents = useMemo(() => data?.events ?? [], [data]);
  const auctions = useMemo(() => dedupeAuctionListings(rawEvents), [rawEvents]);

  return {
    auctions,
    isLoading,
    error: error ? String(error) : null,
    /**
     * True when the query settled empty and no relay answered before the
     * deadline — a connection failure, not an auction-less marketplace.
     */
    relayUnreachable: isSuccess && rawEvents.length === 0 && !(data?.relayReachable ?? true),
    refetch,
  };
}

/**
 * Fetch all bids (kind 30401) for one auction and reduce them to display
 * state (highest bid, sorted list, next minimum bid).
 */
export function useAuctionBids(auction: AuctionListing | null | undefined) {
  const { nostr } = useNostr();
  const address = auction ? auctionAddress(auction.pubkey, auction.dTag) : null;

  const {
    data: rawBids = [],
    isLoading,
    isSuccess,
    isError,
    error,
    refetch,
  } = useQuery<NostrEvent[]>({
    queryKey: ['cashu-auction-bids', address],
    queryFn: async ({ signal }) => {
      if (!address) return [];
      const read = await queryWithReachability(
        (readSignal) =>
          nostr.query(
            [
              {
                kinds: [AUCTION_BID_KIND],
                '#a': [address],
                limit: QUERY_LIMIT,
              },
            ],
            { signal: readSignal },
          ),
        signal,
        TIMEOUT_MS,
      );
      // A timed-out empty read is NOT "zero bids": throwing lets the UI show
      // "Bids unavailable" and disable money-moving actions instead of
      // presenting the starting bid or a closed-with-no-bids settlement.
      if (!read.relayReachable && read.data.length === 0) {
        throw new Error('Bids could not be loaded — relays did not respond.');
      }
      return read.data;
    },
    enabled: !!address,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });

  const bidState: AuctionBidState = useMemo(
    () => summarizeBids(
      rawBids.map(parseAuctionBid).filter((b): b is AuctionBid => b !== null),
      auction?.startingSats ?? 1,
    ),
    [rawBids, auction?.startingSats],
  );

  return {
    bidState,
    isLoading,
    /** True while the latest bid read failed (relay error or timeout). */
    isError,
    isErrorDetail: error,
    /**
     * True once a bid read succeeded. Callers must not treat a pending or
     * failed read as "no bids" — bidding/settlement stays disabled until this
     * is true.
     */
    isSettled: isSuccess,
    refetch,
  };
}
