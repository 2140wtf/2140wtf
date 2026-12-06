import { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { useToast } from '@/hooks/useToast';
import { useBaoMarketCategories } from '@/hooks/useBaoPredictionMarkets';
import { isSelectableMarketCategory } from '@/lib/marketCategories';
import { BAO_MARKET_KIND } from '@/lib/baoMarketParser';
import { baoMarketNetwork, baoMarketsRelay } from '@/lib/baoRelayMarkets';
import { getBaoNetwork } from '@/lib/baoNetwork';
import {
  MARKET_END_TIME_OF_DAY,
  defaultMarketEndDay,
  formatMarketEndUtc,
  marketEndOfDayUtc,
} from '@/lib/marketEnd';

interface CreateBaoMarketDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the market event is published (e.g. to refetch the list). */
  onCreated?: () => void;
}

/**
 * Fallback only: used when `GET /v1/categories` is unreachable. The live
 * catalogue wins whenever it answers (demo and Public Testnet serve different
 * slugs — testnet's largest is `mining`).
 *
 * Keep this list inside bao.markets' canonical taxonomy so a market created
 * offline is still reachable through "All categories".
 */
export const FALLBACK_MARKET_CATEGORIES = [
  { value: 'mining', label: 'mining' },
  { value: 'crypto', label: 'crypto' },
  { value: 'btc-price', label: 'btc-price' },
  { value: 'politics-us', label: 'politics-us' },
] as const;

/**
 * Create a prediction market nostr-natively: publishes a kind-38000 market
 * definition straight to the ₿AO relay, where every relay-first client
 * (this app, and any reader of NIP.md's kind-38000 spec) discovers it — no
 * bao.markets API session needed. Categories land on the markets page; the
 * default `bao-fund` groups community-driven markets together.
 */
export function CreateBaoMarketDialog({ open, onOpenChange, onCreated }: CreateBaoMarketDialogProps) {
  const { user } = useCurrentUser();
  const { mutateAsync: publishEvent, isPending } = useNostrPublish();
  const { toast } = useToast();
  // Publishing on Public Testnet must not tell the user they are creating a
  // signet-demo market: the relay, network tag and settlement are different.
  const network = getBaoNetwork();
  const networkLabel = network === 'testnet' ? 'Public Testnet' : 'signet demo';

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // Options come from the live catalogue — the same list the markets page
  // renders chips for. `fundraiser` (a query alias) and the ₿AO Fund silo are
  // filtered out by isSelectableMarketCategory.
  const { data: apiCategories = [] } = useBaoMarketCategories();
  const categoryOptions = useMemo(() => {
    const live = apiCategories
      .filter((c) => isSelectableMarketCategory(c.slug))
      .map((c) => ({ value: c.slug, label: c.label || c.slug }));
    return live.length > 0
      ? live
      : FALLBACK_MARKET_CATEGORIES.map((c) => ({ value: c.value as string, label: c.label as string }));
  }, [apiCategories]);
  const [category, setCategory] = useState(() => categoryOptions[0]?.value ?? '');
  const [outcomes, setOutcomes] = useState<string[]>(['yes', 'no']);
  // Inclusive calendar-day close. The rule (23:59:59 UTC) lives in
  // src/lib/marketEnd.ts and is shared with the display + docs.
  const [endDate, setEndDate] = useState(() => defaultMarketEndDay(30));

  // A selection that disappears from the catalogue (first render before it
  // loads, or a category that lost its last market) would submit a slug with no
  // picker chip — resync it instead of publishing an unreachable market.
  useEffect(() => {
    if (!categoryOptions.some((o) => o.value === category)) {
      setCategory(categoryOptions[0]?.value ?? '');
    }
  }, [categoryOptions, category]);

  const reset = () => {
    setTitle('');
    setDescription('');
    setCategory(categoryOptions[0]?.value ?? '');
    setOutcomes(['yes', 'no']);
    setEndDate(defaultMarketEndDay(30));
  };

  const patchOutcome = (i: number, value: string) =>
    setOutcomes((prev) => prev.map((o, idx) => (idx === i ? value : o)));

  const validOutcomes = outcomes.map((o) => o.trim()).filter(Boolean);

  const handleCreate = async () => {
    if (!user) {
      toast({ title: 'Log in first', description: 'Creating a market needs an identity to sign with.', variant: 'destructive' });
      return;
    }
    if (validOutcomes.length < 2) {
      toast({ title: 'Need at least two outcomes', variant: 'destructive' });
      return;
    }
    if (!category) {
      toast({ title: 'Pick a category', description: 'The catalogue has not loaded a category to file this market under yet.', variant: 'destructive' });
      return;
    }
    // RULE: a picked day is inclusive and closes at 23:59:59 UTC that day.
    const end = marketEndOfDayUtc(endDate);
    if (!end) {
      toast({
        title: 'Pick a valid end date',
        description: 'Choose the last calendar day the market is open (UTC).',
        variant: 'destructive',
      });
      return;
    }
    if (end <= Math.floor(Date.now() / 1000)) {
      toast({
        title: 'End date must be in the future',
        description: 'Pick a later day; the market closes at 23:59:59 UTC on that day.',
        variant: 'destructive',
      });
      return;
    }
    const id = `market-${crypto.randomUUID()}`;

    try {
      await publishEvent({
        kind: BAO_MARKET_KIND,
        content: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          outcomes: validOutcomes,
        }),
        tags: [
          ['d', id],
          ['title', title.trim()],
          ['c', category],
          ['n', baoMarketNetwork()],
          ['end', String(end)],
          ...validOutcomes.map((o) => ['outcome', o]),
          ['alt', 'Prediction market definition'],
        ],
        relay: baoMarketsRelay(),
      });
      toast({ title: 'Market published', description: 'Live on the ₿AO relay — relay-first clients see it within seconds.' });
      onOpenChange(false);
      reset();
      onCreated?.();
    } catch (e) {
      toast({
        title: 'Publish failed',
        description: e instanceof Error ? e.message : 'Could not publish the market.',
        variant: 'destructive',
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Create prediction market</DialogTitle>
          <DialogDescription>
            Published as a kind-38000 event to the{' '}
            {network === 'testnet' ? 'Public Testnet' : '₿AO'} relay — any Nostr
            client reading market definitions sees it. Trading settles via
            bao.markets ({networkLabel}).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="mkt-title">Question</Label>
            <Input
              id="mkt-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Will Bitcoin reach 214k by 2027?"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mkt-desc">Description (optional)</Label>
            <Textarea
              id="mkt-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Resolution criteria, sources, details…"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="mkt-cat">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="mkt-cat" aria-label="Category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categoryOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mkt-end-date">End date (inclusive, UTC)</Label>
              <Input
                id="mkt-end-date"
                type="date"
                value={endDate}
                min={defaultMarketEndDay(0)}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          {/* The rule is user-visible, not hidden in code. */}
          <p className="text-xs text-muted-foreground" data-testid="market-end-rule">
            The whole selected day is included — it closes at{' '}
            <span className="font-medium text-foreground">
              {marketEndOfDayUtc(endDate)
                ? formatMarketEndUtc(marketEndOfDayUtc(endDate)!)
                : `— (${MARKET_END_TIME_OF_DAY} UTC)`}
            </span>
            .
          </p>

          <div className="space-y-2">
            <Label>Outcomes</Label>
            {outcomes.map((outcome, i) => (
              <div key={i} className="flex gap-2">
                <Input
                  value={outcome}
                  onChange={(e) => patchOutcome(i, e.target.value)}
                  placeholder={`Outcome ${i + 1}`}
                />
                {outcomes.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove outcome"
                    onClick={() => setOutcomes((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            ))}
            {outcomes.length < 6 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOutcomes((prev) => [...prev, ''])}
              >
                <Plus className="size-3.5 mr-1" /> Add outcome
              </Button>
            )}
          </div>

          <Button
            className="w-full"
            disabled={isPending || !title.trim() || validOutcomes.length < 2}
            onClick={handleCreate}
          >
            {isPending ? <Loader2 className="size-4 animate-spin" /> : 'Publish market'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
