// src/pets/shop/components/PetsShopDrawer.tsx

import { useMemo } from 'react';
import { ShoppingBag, Plus, Wallet as WalletIcon, Loader2, RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';

import { usePetsPurchaseItem, estimateCashuSendFee, splitSatsPayment, PET_FIAT_RESERVE_SATS } from '../hooks/usePetsPurchaseItem';
import { PETS_SHOP_ITEMS } from '../lib/pets-shop-items';
import type { UsePetsWalletResult } from '@/pets/core/hooks/usePetsWallet';
import type { NostrPetProfile, PetsCompanion } from '@/pets/core/lib/pets';
import type { NostrEvent } from '@nostrify/nostrify';
import type { CashuWalletState, CashuWalletActions } from '@/hooks/useCashuWallet';
import type { ShopItem, ShopItemCategory } from '../types/shop.types';

interface PetsShopDrawerProps {
  profile: NostrPetProfile | null;
  companion?: PetsCompanion | null;
  externalWallet?: (CashuWalletState & CashuWalletActions) | null;
  walletState: Pick<
    UsePetsWalletResult,
    | 'realWallet'
    | 'baoWallet'
    | 'mode'
    | 'baoApiCashuBalance'
    | 'baoApiBalanceUnavailable'
    | 'baoApiBalanceLoading'
    | 'refreshBaoApiBalances'
  >;
  onCompanionUpdated?: (event: NostrEvent) => void;
}

const CATEGORY_ORDER: ShopItemCategory[] = ['food', 'toy', 'medicine', 'hygiene', 'energy'];
const CATEGORY_LABELS: Record<ShopItemCategory, string> = {
  food: 'Food',
  toy: 'Toys',
  medicine: 'Medicine',
  hygiene: 'Hygiene',
  energy: 'Energy',
};

function effectSummary(effect: ShopItem['effect']): string {
  if (!effect) return '';
  const parts: string[] = [];
  if (effect.hunger) parts.push(`hunger ${effect.hunger > 0 ? '+' : ''}${effect.hunger}`);
  if (effect.happiness) parts.push(`happy ${effect.happiness > 0 ? '+' : ''}${effect.happiness}`);
  if (effect.health) parts.push(`health ${effect.health > 0 ? '+' : ''}${effect.health}`);
  if (effect.hygiene) parts.push(`hygiene ${effect.hygiene > 0 ? '+' : ''}${effect.hygiene}`);
  if (effect.energy) parts.push(`energy ${effect.energy > 0 ? '+' : ''}${effect.energy}`);
  return parts.join(' · ');
}

export function PetsShopDrawer({
  profile,
  companion,
  externalWallet,
  walletState,
  onCompanionUpdated,
}: PetsShopDrawerProps) {
  const {
    realWallet,
    baoWallet,
    mode,
    baoApiCashuBalance,
    baoApiBalanceUnavailable,
    baoApiBalanceLoading,
    refreshBaoApiBalances,
  } = walletState;
  const { mutate: purchase, isPending } = usePetsPurchaseItem(
    profile ?? null,
    companion,
    externalWallet,
    onCompanionUpdated,
    mode,
    {
      // Keep the numeric balance: the purchase hook already falls back to the
      // API when the local NIP-60 mint cannot cover the cost. `undefined`
      // would make it prefer the API even when local sats can pay.
      baoApiCashuBalance,
      refreshBaoApiBalances,
    },
  );

  // The rail label comes from the wallet mode that selected the active
  // wallet, not the profile tag — same source of truth as the purchase hook.
  const isCashuMode = mode === 'cashu';
  // Spendable sats always come from the active wallet's selected mint — the
  // real Cashu wallet in mainnet mode, the BAO signet Cashu wallet in demo
  // mode. The profile `sats` tag (in-game earnings) is not spendable here.
  const walletBalance = externalWallet?.balances?.[externalWallet?.mintUrl ?? ''] ?? 0;
  const walletLoading = externalWallet?.loading ?? false;
  // Starter currency is one fiat rail in two pots: account coins plus the
  // pet-bound fiat balance (spendable above a small reserve).
  const fiatCoins = profile?.coins ?? 0;
  const starterCurrency = fiatCoins + (companion?.fiatBalance ?? 0);
  const starterSpendable = fiatCoins + Math.max(0, (companion?.fiatBalance ?? 0) - PET_FIAT_RESERVE_SATS);
  const demoSats = walletBalance;

  // Independent balance tracking for the two rails shown in the shop header.
  // BAO demo sats are shown from the cashu rail only (the BAO wallet).
  const localBaoSignetBalance = baoWallet?.totalBalance ?? 0;
  const baoSignetBalance = baoApiCashuBalance + localBaoSignetBalance;
  const baoSignetLoading = baoApiBalanceLoading || (baoWallet?.loading ?? false);
  const cashuSatsBalance = realWallet?.totalBalance ?? 0;
  const cashuSatsLoading = realWallet?.loading ?? false;

  const storageMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of profile?.storage ?? []) {
      map.set(item.itemId, item.quantity);
    }
    return map;
  }, [profile?.storage]);

  const grouped = useMemo(() => {
    const groups: Record<ShopItemCategory, ShopItem[]> = {
      food: [],
      toy: [],
      medicine: [],
      hygiene: [],
      energy: [],
    };
    for (const item of PETS_SHOP_ITEMS) {
      if (item.status === 'live') {
        groups[item.type].push(item);
      }
    }
    return groups;
  }, []);

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b">
        <div className="flex items-center gap-2">
          <ShoppingBag className="size-5 text-primary" />
          <h2 className="font-semibold">Pet Shop</h2>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Badge variant="secondary" className="flex items-center gap-1.5">
            <WalletIcon className="size-3" />
            {walletLoading && demoSats === 0 ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <span>{starterCurrency.toLocaleString()} starter</span>
            )}
          </Badge>
          <Badge variant="secondary" className="flex items-center gap-1.5">
            <WalletIcon className="size-3" />
            {baoApiBalanceUnavailable ? (
              <span title="Couldn't fetch the custodial bao.markets balance">
                {localBaoSignetBalance.toLocaleString()} ₿AO signet · API balance unavailable
              </span>
            ) : baoSignetLoading && baoSignetBalance === 0 ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <span>
                {baoSignetBalance.toLocaleString()} ₿AO signet
                {baoApiCashuBalance > 0 && localBaoSignetBalance > 0
                  ? ` (${baoApiCashuBalance.toLocaleString()} API + ${localBaoSignetBalance.toLocaleString()} NIP-60)`
                  : ''}
              </span>
            )}
          </Badge>
          <Badge variant="secondary" className="flex items-center gap-1.5">
            <WalletIcon className="size-3" />
            {cashuSatsLoading && cashuSatsBalance === 0 ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <span>{cashuSatsBalance.toLocaleString()} Cashu sats</span>
            )}
          </Badge>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Refresh BAO signet balance"
            onClick={() => void refreshBaoApiBalances()}
          >
            <RefreshCw className="size-4" />
          </Button>
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="p-4 space-y-6">
          {CATEGORY_ORDER.map((category) => {
            const items = grouped[category];
            if (items.length === 0) return null;
            return (
              <div key={category}>
                <h3 className="text-sm font-medium text-muted-foreground mb-2">{CATEGORY_LABELS[category]}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {items.map((item) => {
                    const owned = storageMap.get(item.id) ?? 0;
                    const fiatPrice = item.fiatPrice ?? item.price;
                    const satsPrice = item.satsPrice ?? item.price;
                    const feeReserve = isCashuMode
                      ? estimateCashuSendFee(satsPrice, externalWallet?.wallet ?? null)
                      : 0;
                    // Mirror the purchase hook's demo-mode split: starter
                    // currency pays first (pet fiat down to its reserve, then
                    // account coins) and the wallet only covers the remainder.
                    // Affordability must account for the starter share —
                    // otherwise the Buy button stays disabled even when
                    // starter currency could pay the whole price, and the sats
                    // price shown would not match what the wallet is actually
                    // charged.
                    const satsSplit = isCashuMode
                      ? { walletSatsCost: satsPrice }
                      : splitSatsPayment(satsPrice, companion?.fiatBalance ?? 0, profile?.coins ?? 0);
                    const satsNeeded = satsSplit.walletSatsCost + (satsSplit.walletSatsCost > 0 ? feeReserve : 0);
                    const canAffordFiat = starterSpendable >= fiatPrice;
                    const canAffordViaApi = !isCashuMode && (
                      baoApiBalanceUnavailable
                      || baoApiCashuBalance >= satsSplit.walletSatsCost
                    );
                    const canAffordViaNip60 = demoSats >= satsNeeded;
                    const canAffordSats = satsSplit.walletSatsCost === 0 || canAffordViaApi || canAffordViaNip60;
                    const canAfford = canAffordFiat || canAffordSats;
                    return (
                      <Card key={item.id} className={cn('overflow-hidden', !canAfford && 'opacity-70')}>
                        <CardContent className="p-3">
                          <div className="flex items-start gap-3">
                            <div className="text-3xl shrink-0">{item.icon}</div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-medium text-sm truncate">{item.name}</p>
                                {owned > 0 && (
                                  <Badge variant="outline" className="shrink-0 text-xs">
                                    ×{owned}
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">{effectSummary(item.effect)}</p>
                              <div className="flex items-center justify-between mt-2 gap-2">
                                <div className="text-xs leading-tight">
                                  <span className={cn('font-semibold', !canAffordFiat && 'text-muted-foreground')}>
                                    {fiatPrice.toLocaleString()} starter
                                  </span>
                                  <span className="text-muted-foreground mx-1">or</span>
                                  <span className={cn('font-semibold', !canAffordSats && 'text-muted-foreground')}>
                                    {satsPrice.toLocaleString()} sats
                                  </span>
                                </div>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={!canAfford || isPending}
                                  onClick={() => {
                                    // In cashu mode always charge real sats;
                                    // otherwise prefer fiat coins and fall back to
                                    // demo sats so the button price matches the
                                    // currency actually deducted.
                                    const useFiat = !isCashuMode && canAffordFiat;
                                    purchase({
                                      itemId: item.id,
                                      price: useFiat ? fiatPrice : satsPrice,
                                      quantity: 1,
                                      currency: useFiat ? 'fiat' : 'sats',
                                    });
                                  }}
                                  className="h-7 px-2 text-xs shrink-0"
                                >
                                  <Plus className="size-3 mr-1" />
                                  Buy
                                </Button>
                              </div>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
