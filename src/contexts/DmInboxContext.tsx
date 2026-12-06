import { createContext } from 'react';

import { useNip17Inbox, type Nip17Conversation } from '@/hooks/useNip17Inbox';
import { useDmReadCursorsSync } from '@/hooks/useDmReadCursorsSync';
import type { Nip17Message } from '@/lib/nip17';

interface DmInboxContextValue {
  conversations: Nip17Conversation[];
  isLoading: boolean;
  /** Non-null when the inbox read failed, so an empty list is not "no messages". */
  loadError: string | null;
  /** Restart the inbox backfill + live subscription (e.g. after a failed read). */
  retry: () => void;
  addMessage: (message: Nip17Message) => void;
}

const DmInboxContext = createContext<DmInboxContextValue>({
  conversations: [],
  isLoading: false,
  loadError: null,
  retry: () => {},
  addMessage: () => {},
});

/**
 * Provides a single shared NIP-17 DM inbox subscription for the whole app.
 *
 * Without this provider, every component that needs the inbox would open its
 * own `kinds: [1059]` REQ, multiplying relay traffic. Wrapping the app allows
 * all consumers to read the same live state.
 */
export function DmInboxProvider({ children }: { children: React.ReactNode }) {
  const { conversations, isLoading, loadError, retry, addMessage } = useNip17Inbox();
  useDmReadCursorsSync();

  return (
    <DmInboxContext.Provider value={{ conversations, isLoading, loadError, retry, addMessage }}>
      {children}
    </DmInboxContext.Provider>
  );
}

export { DmInboxContext };
