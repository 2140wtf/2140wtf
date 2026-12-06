import { useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, ShoppingBag, LayoutGrid, ArrowUpDown, Gavel } from 'lucide-react';
import { useSeoMeta } from '@unhead/react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select';
import { PageHeader } from '@/components/PageHeader';
import { Nip99ListingCard } from '@/components/marketplace/Nip99ListingCard';
import { AuctionCard } from '@/components/marketplace/AuctionCard';
import { CreateAuctionDialog } from '@/components/marketplace/CreateAuctionDialog';
import { ProductListingComposeDialog } from '@/components/marketplace/ProductListingComposeDialog';
import LoginDialog from '@/components/auth/LoginDialog';
import { useOnboarding } from '@/hooks/useOnboarding';
import { Skeleton } from '@/components/ui/skeleton';
import { useAppContext } from '@/hooks/useAppContext';
import { useAuthors, type AuthorData } from '@/hooks/useAuthors';
import { useAuctions } from '@/hooks/useAuctions';
import { useBtcPrices } from '@/hooks/useBtcPrice';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useNip99Listings } from '@/hooks/useNip99Listings';
import { listingPriceInSats } from '@/lib/marketplace';
import { PRODUCT_CATEGORIES, type ListingCategoryValue } from '@/lib/nip99';
import { cn } from '@/lib/utils';

const FILTER_CATEGORIES = [
  { value: 'all', label: 'All listings' },
  ...PRODUCT_CATEGORIES,
];

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'price-low', label: 'Price: lowest' },
  { value: 'price-high', label: 'Price: highest' },
  { value: 'merchant', label: 'Merchant' },
] as const;

type SortValue = (typeof SORT_OPTIONS)[number]['value'];

/** Get a display name for a merchant, falling back to their pubkey. */
function merchantName(pubkey: string, authors?: Map<string, AuthorData>): string {
  const data = authors?.get(pubkey);
  const metadata = data?.metadata;
  return (
    metadata?.display_name?.trim() ||
    metadata?.name?.trim() ||
    pubkey
  );
}

export function MarketPage(): React.JSX.Element {
  const { config } = useAppContext();
  useSeoMeta({
    title: `Shop | ${config.appName}`,
    description: 'Bitcoin art and goods from Nostr NIP-99 classified listings.',
  });

  const { user } = useCurrentUser();
  const { startSignup } = useOnboarding();
  const [loginOpen, setLoginOpen] = useState(false);
  const [category, setCategory] = useState<ListingCategoryValue | 'all'>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortValue>('newest');
  // Two columns by default, one on phones — the same default the prediction
  // markets grid uses.
  const [columns, setColumns] = useState<1 | 2 | 3 | 4>(() => {
    if (typeof window === "undefined") return 2;
    return window.innerWidth < 768 ? 1 : 2;
  });
  const [composeOpen, setComposeOpen] = useState(false);
  const [auctionOpen, setAuctionOpen] = useState(false);
  // 'listings' | 'auctions' — which feed the grid shows.
  const [view, setView] = useState<'listings' | 'auctions'>('listings');

  const {
    auctions,
    isLoading: auctionsLoading,
    error: auctionsError,
    relayUnreachable: auctionsRelayUnreachable,
    refetch: refetchAuctions,
  } = useAuctions();

  const {
    listings,
    isLoading,
    error,
    relayUnreachable,
    refetch,
  } = useNip99Listings({
    category,
    search,
    onlyActive: true,
  });

  const isOnline = useIsOnline();

  // One BTC rate per fiat currency present in the feed, so every supported
  // currency (not just USD) can participate in price sorting. The array is
  // memoized because the rates hook keys queries off its contents.
  const listingCurrencies = useMemo(
    () => listings.map((listing) => listing.price?.currency ?? '').filter(Boolean),
    [listings],
  );
  const { rates: btcRates } = useBtcPrices(listingCurrencies);

  // Hand the auction registry to the detail page: a deep link to
  // /market/auction/:seller/:d needs the parsed listing; the grid is the
  // natural owner of that data. Best-effort sessionStorage handoff.
  useMemo(() => {
    if (auctions.length === 0) return;
    try {
      sessionStorage.setItem('bao_auction_registry', JSON.stringify(auctions));
    } catch {
      // quota/private mode — detail page will show its not-found state
    }
  }, [auctions]);

  const { data: authors } = useAuthors(
    sort === 'merchant' ? listings.map((listing) => listing.pubkey) : [],
  );

  const sortedListings = useMemo(() => {
    const items = [...listings];

    switch (sort) {
      case 'newest':
        break;
      case 'oldest':
        items.reverse();
        break;
      case 'price-low':
      case 'price-high': {
        const ascending = sort === 'price-low';
        items.sort((a, b) => {
          const aSats = listingPriceInSats(a.price, btcRates);
          const bSats = listingPriceInSats(b.price, btcRates);

          if (aSats === undefined && bSats === undefined) {
            return b.createdAt - a.createdAt;
          }
          if (aSats === undefined) return 1;
          if (bSats === undefined) return -1;

          const diff = ascending ? aSats - bSats : bSats - aSats;
          return diff || b.createdAt - a.createdAt;
        });
        break;
      }
      case 'merchant': {
        items.sort((a, b) => {
          const aName = merchantName(a.pubkey, authors);
          const bName = merchantName(b.pubkey, authors);
          return (
            aName.localeCompare(bName, undefined, { sensitivity: 'base' }) ||
            b.createdAt - a.createdAt
          );
        });
        break;
      }
    }

    // Listings with images first; Array.sort is stable, so the chosen
    // ordering is preserved within each group.
    items.sort((a, b) => Number(b.images.length > 0) - Number(a.images.length > 0));

    return items;
  }, [listings, sort, btcRates, authors]);

  // The search box filters the listings already loaded from relays; it does
  // not ask relays for a global search, so an empty result must not imply the
  // item doesn't exist on the network.
  const hasListingFilters = search.trim().length > 0 || category !== 'all';

  const gridItems = useMemo(() => {
    if (view === 'auctions') {
      if (auctions.length > 0) {
        return auctions.map((auction) => <AuctionCard key={auction.id} auction={auction} />);
      }
      if (auctionsLoading) {
        return Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-border bg-card overflow-hidden">
            <Skeleton className="aspect-[4/3] w-full" />
            <div className="p-4 space-y-3">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ));
      }
      if (!isOnline || auctionsError || auctionsRelayUnreachable) {
        return (
          <div className="col-span-full py-20 text-center text-sm text-muted-foreground">
            <div className="space-y-3">
              <p className={auctionsError ? 'text-destructive' : undefined}>
                {!isOnline
                  ? "You're offline — auctions can't load until your connection is back."
                  : auctionsError
                    ? auctionsError
                    : "Couldn't reach any relay, so auctions didn't load. This may not mean there are none."}
              </p>
              <Button variant="outline" size="sm" onClick={() => refetchAuctions()}>
                <RefreshCw className="size-3.5 mr-1.5" />
                Retry
              </Button>
            </div>
          </div>
        );
      }
      return (
        <div className="col-span-full py-20 text-center text-sm text-muted-foreground">
          <p>No auctions yet. Sellers can create one with "Design auction".</p>
        </div>
      );
    }

    // Progressive: render real listings as soon as any have arrived, so the
    // first cards land instantly and the rest fill in as more come back —
    // never make the user stare at skeletons until the whole (slow) query
    // resolves.
    if (sortedListings.length > 0) {
      return sortedListings.map((listing) => <Nip99ListingCard key={listing.id} listing={listing} />);
    }

    if (isLoading) {
      return Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="rounded-2xl border border-border bg-card overflow-hidden">
          <Skeleton className="aspect-[4/3] w-full" />
          <div className="p-4 space-y-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        </div>
      ));
    }

    if (error) {
      return (
        <div className="col-span-full py-20 text-center text-sm text-muted-foreground">
          <div className="space-y-3">
            <p className="text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="size-3.5 mr-1.5" />
              Retry
            </Button>
          </div>
        </div>
      );
    }

    // A settled empty result is only "the shop is empty" when the relays
    // actually answered. Offline / unanswered reads get their own retry state
    // instead of claiming no listings exist.
    if (!isOnline || relayUnreachable) {
      return (
        <div className="col-span-full py-20 text-center text-sm text-muted-foreground">
          <div className="space-y-3">
            <p>
              {!isOnline
                ? "You're offline — listings can't load until your connection is back."
                : "Couldn't reach any relay, so listings didn't load. This may not mean the shop is empty."}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="size-3.5 mr-1.5" />
              Retry
            </Button>
          </div>
        </div>
      );
    }

    return (
      <div className="col-span-full py-20 text-center text-sm text-muted-foreground">
        <p>
          {hasListingFilters
            ? 'No loaded listings match these filters. Try a different category or search term.'
            : 'No active listings found in the loaded feed.'}
        </p>
      </div>
    );
  }, [
    view,
    auctions,
    auctionsLoading,
    auctionsError,
    auctionsRelayUnreachable,
    refetchAuctions,
    isLoading,
    sortedListings,
    error,
    refetch,
    isOnline,
    relayUnreachable,
    hasListingFilters,
  ]);

  return (
    <main>
      <PageHeader
        title="Shop"
        icon={<ShoppingBag className="size-5" />}
        className="sticky top-mobile-bar sidebar:top-0 z-20 bg-background/90 backdrop-blur-md border-b border-border"
      >
        {/* Listings/Auctions toggle lives in the header row, left of the search. */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex shrink-0 rounded-full border border-border p-0.5">
            <button
              type="button"
              onClick={() => setView('listings')}
              className={cn(
                'rounded-full px-3 h-8 text-xs font-medium transition-colors',
                view === 'listings' ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Listings
            </button>
            <button
              type="button"
              onClick={() => setView('auctions')}
              className={cn(
                'flex items-center gap-1 rounded-full px-3 h-8 text-xs font-medium transition-colors',
                view === 'auctions' ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Gavel className="size-3.5" />
              Auctions
            </button>
          </div>
        </div>
        {/* Search lives in the header row so it can use the full remaining width. */}
        <div className="relative flex-1 max-w-md ml-auto">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            type="search"
            placeholder="Filter loaded listings…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-full pl-9"
          />
        </div>
      </PageHeader>

      {/* Pinned control frame: toolbar + disclaimer stay fixed while the
          listing grid scrolls underneath. */}
      <div className="px-[11px] max-w-6xl mx-auto">
        <div className="sticky top-[calc(var(--top-bar-height)+var(--safe-area-inset-top,env(safe-area-inset-top,0px))+3.25rem)] sidebar:top-[3.25rem] z-10 -mx-[11px] px-[11px] bg-background/90 backdrop-blur-md border-b border-border shadow-sm">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-2">
          <Select value={sort} onValueChange={(value) => setSort(value as SortValue)}>
            <SelectTrigger
              className="size-9 shrink-0 rounded-full px-0 justify-center [&>[data-radix-select-trigger-icon]]:hidden"
              aria-label={`Sort by ${SORT_OPTIONS.find((o) => o.value === sort)?.label ?? 'Sort'}`}
            >
              <ArrowUpDown className="size-4 shrink-0 text-muted-foreground" />
              <span className="sr-only">
                {SORT_OPTIONS.find((o) => o.value === sort)?.label ?? 'Sort'}
              </span>
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={category} onValueChange={(value) => setCategory(value as ListingCategoryValue | 'all')}>
            <SelectTrigger className="h-9 w-16 shrink-0 rounded-full justify-center px-2 [&>[data-radix-select-trigger-icon]]:hidden" aria-label="Filter by type">
              <span>Type</span>
            </SelectTrigger>
            <SelectContent>
              {FILTER_CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={String(columns)}
            onValueChange={(value) => setColumns(Number(value) as 1 | 2 | 3 | 4)}
          >
            <SelectTrigger
              className="h-9 w-12 shrink-0 rounded-full justify-center gap-1 px-1.5 [&>[data-radix-select-trigger-icon]]:hidden"
              aria-label={`${columns} ${columns === 1 ? 'column' : 'columns'}`}
            >
              <LayoutGrid className="size-4 shrink-0" />
              <span className="text-xs">{columns}</span>
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 3, 4].map((count) => (
                <SelectItem key={count} value={String(count)}>
                  {count} {count === 1 ? 'column' : 'columns'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button className="size-9 shrink-0 rounded-full" variant="outline" size="icon" onClick={() => refetch()} disabled={isLoading} aria-label="Refresh listings">
            <RefreshCw className={`size-4 ${isLoading ? 'animate-spin' : ''}`} />
          </Button>

          {/* Design auction — visible to everyone; prompts login when logged out. */}
          <Button
            className="h-9 shrink-0 rounded-full px-3"
            variant="outline"
            onClick={() => {
              if (!user) {
                setLoginOpen(true);
                return;
              }
              setAuctionOpen(true);
            }}
            aria-label="Design auction"
          >
            <Gavel className="size-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Design auction</span>
          </Button>
          {/* List product — visible to everyone; prompts login when logged out. */}
          <Button
            className="h-9 shrink-0 rounded-full px-3"
            onClick={() => {
              if (!user) {
                setLoginOpen(true);
                return;
              }
              setComposeOpen(true);
            }}
            aria-label="List product"
          >
            <Plus className="size-4 sm:mr-1.5" />
            <span className="hidden sm:inline">List product</span>
          </Button>
        </div>

        <p className="text-xs text-muted-foreground pb-2">
          Showing NIP-99 classified listings published by Nostr users. Artwork and products are sold by the artists, not by {config.appName}.
        </p>
        </div>

        <div className="pt-4">
        <div
          className={cn(
            'grid gap-4',
            columns === 1 && 'grid-cols-1',
            columns === 2 && 'grid-cols-2',
            columns === 3 && 'grid-cols-3',
            columns === 4 && 'grid-cols-4',
          )}
        >
          {gridItems}
        </div>
        </div>
      </div>

      <ProductListingComposeDialog
        open={composeOpen}
        onOpenChange={setComposeOpen}
        onSuccess={() => refetch()}
      />

      <CreateAuctionDialog
        open={auctionOpen}
        onOpenChange={setAuctionOpen}
        onSuccess={() => {
          setView('auctions');
          refetchAuctions();
        }}
      />

      <LoginDialog
        isOpen={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLogin={() => setLoginOpen(false)}
        onSignupClick={() => {
          setLoginOpen(false);
          startSignup();
        }}
      />
    </main>
  );
}

export default MarketPage;
