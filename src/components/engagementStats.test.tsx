import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { NostrEvent } from '@nostrify/nostrify';

import { ReactionButton } from './ReactionButton';
import { RepostMenu } from './RepostMenu';
import { useEventStats } from '@/hooks/useTrending';
import {
  bumpNip85Counter,
  nip85StatsKey,
  type Nip85EventStats,
} from '@/hooks/useNip85Stats';

const STATS_PUBKEY = 'f'.repeat(64);
const USER_PUBKEY = 'c'.repeat(64);

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@nostrify/react', () => ({
  useNostr: () => ({ nostr: { query: vi.fn(async () => []) } }),
}));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: { nip85StatsPubkey: STATS_PUBKEY } }),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: USER_PUBKEY } }),
}));

vi.mock('@/hooks/useNostrPublish', () => ({
  useNostrPublish: () => ({ mutate: mocks.publish }),
}));

vi.mock('@/hooks/usePublishPreferences', () => ({
  usePublishPreferences: () => ({ isEnabled: () => true }),
}));

vi.mock('@/hooks/useUserReaction', () => ({
  useUserReaction: () => null,
}));

vi.mock('@/hooks/useRepostStatus', () => ({
  useRepostStatus: () => null,
}));

vi.mock('@/hooks/useDeleteEvent', () => ({
  useDeleteEvent: () => ({ mutate: vi.fn() }),
}));

vi.mock('@/hooks/useToast', () => ({
  toast: mocks.toast,
  useToast: () => ({ toast: mocks.toast }),
}));

vi.mock('@/lib/rebroadcastEvent', () => ({
  rebroadcastEvent: vi.fn(),
}));

vi.mock('@/components/QuickReactMenu', () => ({
  QuickReactMenu: () => null,
}));

vi.mock('@/components/ReplyComposeModal', () => ({
  ReplyComposeModal: () => null,
}));

vi.mock('@/components/CustomEmoji', () => ({
  RenderResolvedEmoji: () => null,
  CustomEmojiImg: () => null,
}));

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

function makeEvent(): NostrEvent {
  return {
    id: 'e'.repeat(64),
    pubkey: 'a'.repeat(64),
    kind: 1,
    created_at: 1000,
    content: 'hello',
    sig: 'sig',
    tags: [],
  };
}

const INITIAL_STATS: Nip85EventStats = {
  commentCount: 0,
  repostCount: 0,
  reactionCount: 3,
  zapCount: 0,
  zapAmount: 0,
};

function StatsProbe({ event }: { event: NostrEvent }) {
  const { data } = useEventStats(event.id, event);
  return (
    <div data-testid="stats">{`reactions:${data.reactions} reposts:${data.reposts} replies:${data.replies}`}</div>
  );
}

function setup(event: NostrEvent, children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(nip85StatsKey(event.id, STATS_PUBKEY, event), INITIAL_STATS);

  const view = render(
    <QueryClientProvider client={queryClient}>
      {children}
      <StatsProbe event={event} />
    </QueryClientProvider>,
  );

  return { queryClient, view };
}

beforeEach(() => {
  mocks.publish.mockReset();
  mocks.toast.mockReset();
});

describe('optimistic engagement updates', () => {
  it('updates the NIP-85 reaction count after reacting', async () => {
    const event = makeEvent();
    const { queryClient } = setup(
      event,
      <ReactionButton
        eventId={event.id}
        eventPubkey={event.pubkey}
        eventKind={event.kind}
        reactedEvent={event}
        reactionCount={3}
      />,
    );

    fireEvent.doubleClick(screen.getByTitle('React'));

    await waitFor(() => {
      expect(screen.getByTestId('stats')).toHaveTextContent('reactions:4');
    });
    expect(
      queryClient.getQueryData<Nip85EventStats>(nip85StatsKey(event.id, STATS_PUBKEY, event))?.reactionCount,
    ).toBe(4);
    // The old, removed key must not be written.
    expect(queryClient.getQueryData(['event-stats', event.id])).toBeUndefined();
  });

  it('increments the visible repost count when reposting', async () => {
    const event = makeEvent();
    setup(
      event,
      <RepostMenu event={event}>
        <button type="button">repost-trigger</button>
      </RepostMenu>,
    );

    fireEvent.click(screen.getByText('Repost'));

    await waitFor(() => {
      expect(screen.getByTestId('stats')).toHaveTextContent('reposts:1');
    });
  });

  it('increments the visible reply count when a reply is counted', async () => {
    const event = makeEvent();
    const { queryClient } = setup(event, null);

    act(() => {
      bumpNip85Counter(
        queryClient,
        nip85StatsKey(event.id, STATS_PUBKEY, event),
        'commentCount',
        1,
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('stats')).toHaveTextContent('replies:1');
    });
  });
});
