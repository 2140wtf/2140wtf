import { useMemo } from 'react';
import type { NostrEvent } from '@nostrify/nostrify';

import { parsePetsEvent } from '@/pets/core/lib/pets';
import { PetsSocialActions } from '@/components/PetsSocialActions';
import type { InventoryAction } from '@/pets/actions/lib/pets-action-utils';

interface PetsFeedSocialActionsProps {
  event: NostrEvent;
  onInteractionSuccess: (action: InventoryAction) => void;
}

/**
 * Lazy boundary that parses the full kind 31124 Pets state and renders the
 * social-action popover. Keeping this behind a dynamic import means the feed
 * card never statically pulls the Pets core bundle.
 */
export function PetsFeedSocialActions({ event, onInteractionSuccess }: PetsFeedSocialActionsProps) {
  const companion = useMemo(() => parsePetsEvent(event), [event]);
  if (!companion) return null;
  return (
    <PetsSocialActions
      event={event}
      source="pets-feed"
      companion={companion}
      onInteractionSuccess={onInteractionSuccess}
    />
  );
}
