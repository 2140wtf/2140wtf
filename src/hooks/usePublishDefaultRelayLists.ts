import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useAppContext } from '@/hooks/useAppContext';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useNostrPublish } from '@/hooks/useNostrPublish';
import { usePublishPreferences } from '@/hooks/usePublishPreferences';
import {
  APP_RELAYS,
  defaultDmInboxRelayTags,
  defaultNip65RelayTags,
  defaultRelayListPublishRelays,
} from '@/lib/appRelays';

export interface PublishDefaultRelayListsResult {
  /** True when the feature was allowed and publish was attempted. */
  attempted: boolean;
  relayListPublished: boolean;
  dmListPublished: boolean;
  /** Present when the kind-10002 relay list publish failed. */
  error?: unknown;
}

/**
 * Publish bootstrap relay lists for a freshly-created account:
 *
 * - kind 10002 (NIP-65): the small default read/write relay set, so other
 *   clients can discover the new npub's outbox/inbox.
 * - kind 10050 (NIP-17): the default DM inbox relay list.
 *
 * Both are published to the default write relays plus the NIP-65 indexers.
 * The local NIP-65 config and query cache are seeded from the signed event so
 * the new account has a personal relay list immediately, without waiting for
 * the next fetch. Callers pass `expectedPubkey` as a guard so onboarding can
 * never overwrite another active account's relay lists.
 */
export function usePublishDefaultRelayLists() {
  const { mutateAsync: publishEvent } = useNostrPublish();
  const { isEnabled } = usePublishPreferences();
  const { updateConfig } = useAppContext();
  const { user } = useCurrentUser();
  const queryClient = useQueryClient();

  return useCallback(
    async (expectedPubkey?: string): Promise<PublishDefaultRelayListsResult> => {
      if (!user) {
        return { attempted: false, relayListPublished: false, dmListPublished: false };
      }
      if (expectedPubkey && user.pubkey !== expectedPubkey) {
        return { attempted: false, relayListPublished: false, dmListPublished: false };
      }
      if (!isEnabled('publishRelayList')) {
        return { attempted: false, relayListPublished: false, dmListPublished: false };
      }

      const relays = defaultRelayListPublishRelays();
      const [relayListResult, dmListResult] = await Promise.allSettled([
        publishEvent({
          kind: 10002,
          content: '',
          tags: defaultNip65RelayTags(),
          relays,
        }),
        publishEvent({
          kind: 10050,
          content: '',
          tags: defaultDmInboxRelayTags(),
          relays,
        }),
      ]);

      let relayListPublished = false;
      let error: unknown;
      if (relayListResult.status === 'fulfilled') {
        relayListPublished = true;
        const event = relayListResult.value;
        updateConfig((current) => ({
          ...current,
          relayMetadata: {
            relays: APP_RELAYS.relays.map((relay) => ({ ...relay })),
            updatedAt: event.created_at,
          },
        }));
        queryClient.setQueryData(['relayList', user.pubkey], event);
        void queryClient.invalidateQueries({ queryKey: ['relayList', user.pubkey] });
      } else {
        error = relayListResult.reason;
      }

      let dmListPublished = false;
      if (dmListResult.status === 'fulfilled') {
        dmListPublished = true;
      } else {
        console.warn('Default NIP-17 DM relay list publish failed:', dmListResult.reason);
      }

      return { attempted: true, relayListPublished, dmListPublished, ...(error ? { error } : {}) };
    },
    [user, isEnabled, publishEvent, updateConfig, queryClient],
  );
}
