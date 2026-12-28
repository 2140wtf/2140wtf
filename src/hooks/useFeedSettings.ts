import { type FeedSettings } from "@/contexts/AppContext";
import { useAppContext } from "@/hooks/useAppContext";
import { useEncryptedSettings } from "@/hooks/useEncryptedSettings";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { SIDEBAR_ITEMS, SIDEBAR_ITEM_IDS, SIDEBAR_DIVIDER_ID, isNostrUri, isExternalUri, isNsiteUri } from "@/lib/sidebarItems";
import { useCallback, useEffect, useMemo } from "react";

// ── Order computation ─────────────────────────────────────────────────────────

/** Default sidebar order for fresh installs. */
const DEFAULT_SIDEBAR_ORDER = [
  "feed",
  "wallet",
  "market",
  "notifications",
  "events",
  "messages",
  "2140-social",
  "bao-fund",
  "prediction-markets",
  "court",
  "polls",
  "media",
  "pets",
  "lightning-observatory",
  "btcmap",
];

/** Map of legacy sidebar item IDs to their current replacements. */
const SIDEBAR_ID_MIGRATIONS: Record<string, string> = {
  'emoji-packs': 'emojis',
  'shop': 'badges',
  'achievements': 'badges',
  'music': 'media',
  'videos': 'media',
  'bao-funding': 'bao-fund',
  // The legacy ₿AO Chat (Concord V2) group entry is now the 2140 Trollbox
  // top-level item; the three ₿AO links below it render as standalone rows.
  'bao-chat': '2140-social',
  // The observatory used to be an external-URI sidebar item pointing at the
  // /i/ discussion page; it is now a first-class in-app page.
  'https://lightningobservatory.com/': 'lightning-observatory',
};

/**
 * Compute the ordered list of visible sidebar items.
 *
 * `sidebarOrder` is the source of truth. Items present in the array
 * are shown; items absent are hidden. Unknown IDs are silently dropped.
 * When sidebarOrder is empty (fresh install), produces a default order.
 */
function computeOrderedItems(
  sidebarOrder: string[],
): string[] {
  if (sidebarOrder.length === 0) {
    return DEFAULT_SIDEBAR_ORDER;
  }

  const ordered: string[] = [];
  const seen = new Set<string>();

  for (let item of sidebarOrder) {
    // Dividers are allowed multiple times — don't deduplicate them
    if (item === SIDEBAR_DIVIDER_ID) {
      ordered.push(item);
      continue;
    }

    // Migrate legacy IDs
    item = SIDEBAR_ID_MIGRATIONS[item] ?? item;

    if (seen.has(item)) continue;
    seen.add(item);

    if (SIDEBAR_ITEM_IDS.has(item) || isNostrUri(item) || isExternalUri(item) || isNsiteUri(item)) {
      ordered.push(item);
    }
    // else: unknown entry — skip
  }

  return ordered;
}

/**
 * Compute the list of items available to add to the sidebar.
 * Returns sidebar items not currently in the ordered list.
 */
export interface HiddenSidebarItem {
  /** Identifier to pass to addToSidebar. */
  id: string;
  /** Display label. */
  label: string;
}

function computeHiddenItems(
  orderedItems: string[],
): HiddenSidebarItem[] {
  const visibleSet = new Set(orderedItems);
  const hidden: HiddenSidebarItem[] = [];

  for (const item of SIDEBAR_ITEMS) {
    if (!visibleSet.has(item.id)) {
      hidden.push({ id: item.id, label: item.label });
    }
  }

  return hidden;
}

// ── Hook ──────────────────────────────────────────────────────────────────────

/**
 * Hook to get and update feed settings and manage sidebar order.
 */
export function useFeedSettings() {
  const { config, updateConfig } = useAppContext();
  const { updateSettings } = useEncryptedSettings();
  const { user } = useCurrentUser();

  const orderedItems = useMemo(
    () => computeOrderedItems(config.sidebarOrder),
    [config.sidebarOrder],
  );

  const hiddenItems = useMemo(
    () => computeHiddenItems(orderedItems),
    [orderedItems],
  );

  // Migration: FAL LIVE TV was removed. Scrub it from stored sidebar orders
  // (including synced ones) so accounts do not keep a dangling entry.
  useEffect(() => {
    const order = config.sidebarOrder;
    if (!order.includes("fal-live")) return;

    const next = order.filter((id) => id !== "fal-live");
    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  // Migration: keep Shop and Media directly above Notifications in the main
  // menu (order: Shop, Media, Notifications).
  useEffect(() => {
    const order = config.sidebarOrder;
    if (order.length === 0) return;
    const marketIdx = order.indexOf("market");
    const mediaIdx = order.indexOf("media");
    const notifIdx = order.indexOf("notifications");
    if (marketIdx === -1 || mediaIdx === -1 || notifIdx === -1) return;
    if (marketIdx === notifIdx - 2 && mediaIdx === notifIdx - 1) return; // already arranged

    const next = order.filter((id) => id !== "market" && id !== "media");
    const notifPos = next.indexOf("notifications");
    next.splice(notifPos, 0, "media");
    next.splice(next.indexOf("media"), 0, "market");

    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  // Migration: keep Events directly below Notifications in the main menu.
  // Leave Orders untouched when the user has hidden Events or Notifications.
  useEffect(() => {
    const order = config.sidebarOrder;
    if (order.length === 0) return;
    const notifIdx = order.indexOf("notifications");
    const eventsIdx = order.indexOf("events");
    if (notifIdx === -1 || eventsIdx === -1) return;
    if (eventsIdx === notifIdx + 1) return;

    const next = order.filter((id) => id !== "events");
    next.splice(next.indexOf("notifications") + 1, 0, "events");

    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  // Migration: make sure Polls is visible in the sidebar right below Shop.
  // This only runs once for users whose saved order predates the Polls item.
  useEffect(() => {
    const order = config.sidebarOrder;
    if (order.length === 0 || order.includes("polls")) return;

    const next = [...order];
    const merchantsIdx = next.findIndex((id) => id === "market" || id === "prediction-markets");
    if (merchantsIdx !== -1) {
      next.splice(merchantsIdx + 1, 0, "polls");
    } else {
      next.push("polls");
    }

    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  // Migration: make sure Media is visible in the sidebar right below Polls.
  // This only runs once for users whose saved order predates the Media group.
  useEffect(() => {
    const order = config.sidebarOrder;
    if (order.length === 0 || order.includes("media")) return;

    const next = [...order];
    const pollsIdx = next.indexOf("polls");
    if (pollsIdx !== -1) {
      next.splice(pollsIdx + 1, 0, "media");
    } else {
      next.push("media");
    }

    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  // Migration: move Wallet above Chat and add Lightning Observatory below Nostr Pets.
  useEffect(() => {
    const order = config.sidebarOrder;
    if (order.length === 0) return;

    const observatoryId = "lightning-observatory";
    const legacyObservatoryEntry = "https://lightningobservatory.com/";
    const next = [...order];
    let changed = false;

    const walletIdx = next.indexOf("wallet");
    const messagesIdx = next.indexOf("messages");
    if (walletIdx !== -1 && messagesIdx !== -1 && walletIdx > messagesIdx) {
      next.splice(walletIdx, 1);
      next.splice(messagesIdx, 0, "wallet");
      changed = true;
    }

    const hasObservatory = next.includes(observatoryId) || next.includes(legacyObservatoryEntry);
    if (!hasObservatory) {
      const petsIdx = next.indexOf("pets");
      if (petsIdx !== -1) {
        next.splice(petsIdx + 1, 0, observatoryId);
      } else {
        next.push(observatoryId);
      }
      changed = true;
    }

    if (!changed) return;

    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  // Migration: insert 2140 Trollbox + the three ₿AO links below Chat. Replaces
  // the legacy ₿AO Chat group entry; existing "bao-chat" rows display as
  // 2140 Trollbox via SIDEBAR_ID_MIGRATIONS and dedupe against this insert.
  useEffect(() => {
    const order = config.sidebarOrder;
    if (order.length === 0) return;

    const required = ["2140-social", "bao-fund", "prediction-markets", "court"];
    if (required.every((id) => order.includes(id))) return;

    const next = [...order];
    let insertAt = next.indexOf("messages");
    insertAt = insertAt === -1 ? next.length : insertAt + 1;
    for (const id of required) {
      if (!next.includes(id)) {
        next.splice(insertAt, 0, id);
        insertAt += 1;
      }
    }

    updateConfig((current) => ({ ...current, sidebarOrder: next }));
    if (user) {
      updateSettings.mutateAsync({ sidebarOrder: next }).catch(() => {});
    }
  }, [config.sidebarOrder, updateConfig, updateSettings, user]);

  const updateFeedSettings = useCallback(
    (patch: Partial<FeedSettings>) => {
      updateConfig((currentConfig) => ({
        ...currentConfig,
        feedSettings: {
          ...config.feedSettings,
          ...currentConfig.feedSettings,
          ...patch,
        },
      }));
    },
    [config.feedSettings, updateConfig],
  );

  const updateSidebarOrder = useCallback(
    (newOrder: string[]) => {
      updateConfig((currentConfig) => ({
        ...currentConfig,
        sidebarOrder: newOrder,
      }));
      if (user) {
        updateSettings.mutateAsync({ sidebarOrder: newOrder }).catch(() => {});
      }
    },
    [updateConfig, updateSettings, user],
  );

  /**
   * Get the effective sidebar order, using the computed default when the
   * persisted order is empty or undefined (fresh install).
   */
  const getEffectiveOrder = useCallback(
    (persisted: string[] | undefined) => persisted?.length ? persisted : orderedItems,
    [orderedItems],
  );

  /** Add an item to the sidebar (append to sidebarOrder). */
  const addToSidebar = useCallback(
    (id: string) => {
      updateConfig((currentConfig) => {
        const currentOrder = getEffectiveOrder(currentConfig.sidebarOrder);
        if (currentOrder.includes(id)) return currentConfig;
        const newOrder = [...currentOrder, id];
        if (user) {
          updateSettings.mutateAsync({ sidebarOrder: newOrder }).catch(() => {});
        }
        return {
          ...currentConfig,
          sidebarOrder: newOrder,
        };
      });
    },
    [getEffectiveOrder, updateConfig, updateSettings, user],
  );

  /** Append a divider to the sidebar. */
  const addDividerToSidebar = useCallback(
    () => {
      updateConfig((currentConfig) => {
        const currentOrder = getEffectiveOrder(currentConfig.sidebarOrder);
        const newOrder = [...currentOrder, SIDEBAR_DIVIDER_ID];
        if (user) {
          updateSettings.mutateAsync({ sidebarOrder: newOrder }).catch(() => {});
        }
        return { ...currentConfig, sidebarOrder: newOrder };
      });
    },
    [getEffectiveOrder, updateConfig, updateSettings, user],
  );

  /** Remove an item from the sidebar. If index is provided, removes by position (needed for dividers). */
  const removeFromSidebar = useCallback(
    (id: string, index?: number) => {
      updateConfig((currentConfig) => {
        const currentOrder = getEffectiveOrder(currentConfig.sidebarOrder);
        const newOrder = index !== undefined
          ? currentOrder.filter((_, i) => i !== index)
          : currentOrder.filter((r) => r !== id);
        if (user) {
          updateSettings.mutateAsync({ sidebarOrder: newOrder }).catch(() => {});
        }
        return {
          ...currentConfig,
          sidebarOrder: newOrder,
        };
      });
    },
    [getEffectiveOrder, updateConfig, updateSettings, user],
  );

  return {
    feedSettings: config.feedSettings,
    updateFeedSettings,
    /** Ordered list of visible sidebar item IDs. */
    orderedItems,
    /** Items available to add to the sidebar. */
    hiddenItems,
    /** Persist a new order for the sidebar. */
    updateSidebarOrder,
    /** Add an item to sidebar (append to order). */
    addToSidebar,
    /** Append a divider to the sidebar. */
    addDividerToSidebar,
    /** Remove an item from sidebar (remove from order). */
    removeFromSidebar,
  };
}
