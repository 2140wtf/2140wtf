import { writeClipboardText } from '@/lib/clipboard';
import { useState } from 'react';
import { nip19 } from 'nostr-tools';
import { useNavigate } from 'react-router-dom';
import { getDisplayName } from '@/lib/getDisplayName';

import {
  Bookmark,
  ClipboardCopy,
  AtSign,
  BellOff,
  VolumeX,
  Flag,
  Pin,
  FileJson,
  Trash2,
  StickyNote,
  ListPlus,
  PanelLeft,
  Copy,
  Check,
  Radio,
  RotateCcw,
  UserX,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { EmbeddedPost } from '@/components/EmbeddedPost';
import { EventRecoveryDialog } from '@/components/EventRecoveryDialog';
import { ReplyComposeModal } from '@/components/ReplyComposeModal';
import { ReportDialog } from '@/components/ReportDialog';
import { AddToListDialog } from '@/components/AddToListDialog';
import { useNostr } from '@nostrify/react';
import { useAppContext } from '@/hooks/useAppContext';
import { useBookmarks } from '@/hooks/useBookmarks';
import { usePinnedNotes } from '@/hooks/usePinnedNotes';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAuthor } from '@/hooks/useAuthor';
import { useMuteList } from '@/hooks/useMuteList';
import { useDeleteEvent } from '@/hooks/useDeleteEvent';
import { useFeedSettings } from '@/hooks/useFeedSettings';
import { useShareOrigin } from '@/hooks/useShareOrigin';
import { buildShareUrl } from '@/lib/shareLinks';
import { encodeEventAddress } from '@/lib/encodeEvent';
import { isReplaceableLikeKind } from '@/lib/eventKinds';
import { getNsiteSubdomain } from '@/lib/nsiteSubdomain';
import { toast } from '@/hooks/useToast';
import { impactLight } from '@/lib/haptics';
import { cn } from '@/lib/utils';
import type { NostrEvent } from '@nostrify/nostrify';

interface NoteMoreMenuProps {
  event: NostrEvent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface MenuItemProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  destructive?: boolean;
  /** Optional second line, e.g. the truncated npub behind a nameless key. */
  sublabel?: string;
}

function MenuItem({ icon, label, onClick, destructive, sublabel }: MenuItemProps) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        'flex items-center gap-4 w-full px-5 py-3 text-[15px] transition-colors hover:bg-secondary/60',
        destructive ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate">{label}</span>
        {sublabel && (
          <span className="block truncate font-mono text-[11px] text-muted-foreground/70">
            {sublabel}
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * The root event id of the conversation a reply belongs to.
 *
 * NIP-10 marked threads carry `["e", id, relay, "root"]`; legacy positional
 * threads (still emitted by older clients) have no marker and put the root
 * first. Falling back to `event.id` would mute only the single reply.
 */
function getThreadRootId(event: NostrEvent): string {
  const eTags = event.tags.filter(([name]) => name === 'e');
  const markedRoot = eTags.find(([, , , marker]) => marker === 'root')?.[1];
  return markedRoot ?? eTags[0]?.[1] ?? event.id;
}

/**
 * Encode the NIP-19 identifier for an event — naddr for replaceable/addressable,
 * nevent otherwise. `relayHints` embeds the relays the event was seen on, so a
 * shared link resolves even when the recipient's relays (and the author's
 * outbox relays) don't hold the event.
 */
function encodeEventNip19(event: NostrEvent, relayHints?: string[]): string {
  return encodeEventAddress(event, relayHints);
}

/**
 * Up to 3 app relays to embed as NIP-19 relay hints in links that leave the
 * app — the pool this client read the event from is the best hint we have for
 * where a recipient can fetch it.
 */
function useShareRelayHints(): string[] {
  const { config } = useAppContext();
  return config.appRelays.slice(0, 3);
}

interface EventJsonDialogProps {
  event: NostrEvent;
  nip19Id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    writeClipboardText(text);
    setCopied(true);
    toast({ title: `${label} copied to clipboard` });
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleCopy}
      className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
    >
      {copied ? <Check className="size-3.5 text-green-500" /> : <Copy className="size-3.5" />}
    </Button>
  );
}

function EventJsonDialog({ event, nip19Id, open, onOpenChange }: EventJsonDialogProps) {
  const { nostr } = useNostr();
  const [broadcasting, setBroadcasting] = useState(false);

  const jsonText = JSON.stringify(event, null, 2);

  const handleBroadcast = async () => {
    setBroadcasting(true);
    try {
      await nostr.event(event, { signal: AbortSignal.timeout(5000) });
      toast({ title: 'Event broadcast to relays' });
    } catch {
      toast({ title: 'Failed to broadcast event', variant: 'destructive' });
    } finally {
      setBroadcasting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85dvh] flex flex-col gap-0 p-0 rounded-2xl overflow-hidden">
        <DialogHeader className="px-5 pt-5 pb-3 shrink-0">
          <DialogTitle className="text-base font-semibold">Event Details</DialogTitle>
        </DialogHeader>

        <div className="px-5 pb-3 shrink-0">
          <p className="text-xs font-medium text-muted-foreground mb-1">Event ID</p>
          <div className="relative flex items-center bg-muted rounded-lg px-3 py-2">
            <p className="font-mono text-xs break-all text-foreground/80 flex-1 pr-2 select-all">
              {nip19Id}
            </p>
            <CopyButton text={nip19Id} label="Event ID" />
          </div>
        </div>

        <div className="px-5 pb-5 flex flex-col flex-1 min-h-0">
          <p className="text-xs font-medium text-muted-foreground mb-1">Raw JSON</p>
          <div className="relative flex-1 min-h-0 overflow-auto rounded-lg bg-muted border border-border">
            <div className="sticky top-2 right-2 float-right mr-2">
              <CopyButton text={jsonText} label="Event JSON" />
            </div>
            <pre className="p-4 text-xs font-mono text-foreground/80 whitespace-pre leading-relaxed">
              {jsonText}
            </pre>
          </div>
        </div>

        <div className="px-5 pb-5 shrink-0">
          <Button
            variant="outline"
            className="w-full gap-2"
            onClick={handleBroadcast}
            disabled={broadcasting}
          >
            <Radio className="size-4" />
            {broadcasting ? 'Broadcasting...' : 'Broadcast Event'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function NoteMoreMenu({ event, open, onOpenChange }: NoteMoreMenuProps) {
  // These states live here (not in NoteMoreMenuContent) so they persist after the menu closes
  const [reportOpen, setReportOpen] = useState(false);
  const [mentionComposeOpen, setMentionComposeOpen] = useState(false);
  const [addToListOpen, setAddToListOpen] = useState(false);
  const [eventJsonOpen, setEventJsonOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  const { mutate: deleteEvent, isPending: isDeleting } = useDeleteEvent();

  const relayHints = useShareRelayHints();
  const nip19Id = encodeEventNip19(event, relayHints);
  const mentionContent = `nostr:${nip19.npubEncode(event.pubkey)} `;

  const handleDelete = () => {
    const dTag = event.tags.find(([name]) => name === 'd')?.[1];
    deleteEvent(
      { eventId: event.id, eventKind: event.kind, eventPubkey: event.pubkey, eventDTag: dTag },
      {
        onSuccess: () => {
          setDeleteConfirmOpen(false);
          toast({ title: 'Post deleted' });
        },
        onError: () => {
          toast({ title: 'Failed to delete post', variant: 'destructive' });
        },
      },
    );
  };

  return (
    <>
      {open && (
        <NoteMoreMenuContent
          event={event}
          open={open}
          onOpenChange={onOpenChange}
          onReport={() => {
            onOpenChange(false);
            setTimeout(() => setReportOpen(true), 150);
          }}
          onMention={() => {
            onOpenChange(false);
            setTimeout(() => setMentionComposeOpen(true), 150);
          }}
          onAddToList={() => {
            onOpenChange(false);
            setTimeout(() => setAddToListOpen(true), 150);
          }}
          onViewEventJson={() => {
            onOpenChange(false);
            setTimeout(() => setEventJsonOpen(true), 150);
          }}
          onDelete={() => {
            onOpenChange(false);
            setTimeout(() => setDeleteConfirmOpen(true), 150);
          }}
          onRestore={() => {
            onOpenChange(false);
            setTimeout(() => setRecoveryOpen(true), 150);
          }}
        />
      )}

      <ReportDialog event={event} open={reportOpen} onOpenChange={setReportOpen} />

      <ReplyComposeModal
        open={mentionComposeOpen}
        onOpenChange={setMentionComposeOpen}
        initialContent={mentionContent}
        title="New post"
      />

      <AddToListDialog
        pubkey={event.pubkey}
        open={addToListOpen}
        onOpenChange={setAddToListOpen}
      />

      <EventJsonDialog
        event={event}
        nip19Id={nip19Id}
        open={eventJsonOpen}
        onOpenChange={setEventJsonOpen}
      />

      <EventRecoveryDialog
        event={event}
        open={recoveryOpen}
        onOpenChange={setRecoveryOpen}
      />

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete post?</AlertDialogTitle>
            <AlertDialogDescription>
              This will request deletion from relays. Some relays may still keep a copy of the original event. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleDelete();
              }}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

interface NoteMoreMenuContentProps extends NoteMoreMenuProps {
  onReport: () => void;
  onMention: () => void;
  onAddToList: () => void;
  onViewEventJson: () => void;
  onDelete: () => void;
  onRestore: () => void;
}

function NoteMoreMenuContent({ event, open, onOpenChange, onReport, onMention, onAddToList, onViewEventJson, onDelete, onRestore }: NoteMoreMenuContentProps) {
  const navigate = useNavigate();
  const { user } = useCurrentUser();
  const shareOrigin = useShareOrigin();
  const { isBookmarked, toggleBookmark } = useBookmarks();
  const bookmarked = isBookmarked(event.id);
  const { isPinned, togglePin } = usePinnedNotes(user?.pubkey);
  const pinned = isPinned(event.id);
  const isOwnPost = user?.pubkey === event.pubkey;
  const isRestorable = isOwnPost && isReplaceableLikeKind(event.kind);
  const author = useAuthor(event.pubkey);
  // Use the shared fallback chain so a nameless key reads as "Anon-<npub tail>"
  // instead of the generic "Anonymous" — these campaigns are exactly the
  // nameless-key case, and a placeholder label makes them indistinguishable.
  const displayName = getDisplayName(author.data?.metadata, event.pubkey);
  const npub = nip19.npubEncode(event.pubkey);
  const npubShort = `${npub.slice(0, 12)}…${npub.slice(-5)}`;
  const { addMute, removeMute, isMuted } = useMuteList();
  const userMuted = isMuted('pubkey', event.pubkey);
  const { addToSidebar, removeFromSidebar, orderedItems } = useFeedSettings();
  const relayHints = useShareRelayHints();

  const nip19Id = encodeEventNip19(event);
  const nostrUri = `nostr:${nip19Id}`;

  // Named nsite events (35128) use the nsite:// scheme in the sidebar for auto-play behavior.
  // Root sites (15128) can't be rendered as sidebar items (no naddr), so they use the normal nostr: URI.
  const isNamedNsite = event.kind === 35128;
  const nsiteUri = isNamedNsite ? `nsite://${getNsiteSubdomain(event)}` : undefined;
  const sidebarUri = nsiteUri ?? nostrUri;
  const isInSidebar = orderedItems.includes(sidebarUri);

  const close = () => onOpenChange(false);

  const handleViewPostDetails = () => {
    navigate(`/${nip19Id}`);
    close();
  };

  const handleCopyLink = () => {
    // Hints go only into the LEAVING-the-app URL: the sidebar URI above stays
    // hint-free (it's persisted in settings), but a copied link must resolve
    // for someone whose relays never saw the event.
    const url = buildShareUrl(shareOrigin, `/${encodeEventNip19(event, relayHints)}`);
    writeClipboardText(url);
    toast({ title: 'Link copied to clipboard' });
    close();
  };

  const handleBookmark = () => {
    impactLight();
    toggleBookmark.mutate(event.id, {
      onError: () => {
        toast({ title: 'Failed to update bookmark', variant: 'destructive' });
      },
    });
    close();
  };

  const handleToggleSidebar = () => {
    if (isInSidebar) {
      removeFromSidebar(sidebarUri);
      toast({ title: 'Removed from sidebar' });
    } else {
      addToSidebar(sidebarUri);
      toast({ title: 'Added to sidebar' });
    }
    close();
  };

  const handleTogglePin = () => {
    impactLight();
    togglePin.mutate(event.id, {
      onSuccess: () => {
        toast({ title: pinned ? 'Unpinned from profile' : 'Pinned to profile' });
      },
      onError: () => {
        toast({ title: 'Failed to update pinned posts', variant: 'destructive' });
      },
    });
    close();
  };

  const handleMuteConversation = () => {
    impactLight();
    const threadId = getThreadRootId(event);
    const threadMuted = isMuted('thread', threadId);
    const mutation = threadMuted ? removeMute : addMute;
    mutation.mutate(
      { type: 'thread', value: threadId },
      {
        onSuccess: () => {
          toast({ title: threadMuted ? 'Conversation unmuted' : 'Conversation muted' });
        },
        onError: (error) => {
          toast({
            title: 'Failed to update conversation mute',
            description: error.message,
            variant: 'destructive',
          });
        },
      },
    );
    close();
  };

  const handleMuteUser = () => {
    const muteItem = { type: 'pubkey' as const, value: event.pubkey };
    const mutation = userMuted ? removeMute : addMute;
    mutation.mutate(muteItem, {
      onSuccess: () => {
        toast({ title: userMuted ? `Unmuted @${displayName}` : `Muted @${displayName}` });
      },
      onError: () => {
        toast({ title: userMuted ? 'Failed to unmute user' : 'Failed to mute user', variant: 'destructive' });
      },
    });
    close();
  };

  /**
   * Block hides the author everywhere: their replies are muted by pubkey, so
   * the conversation's own mute is not needed (and would hide the user's own
   * post, plus everyone else's replies, for that thread).
   */
  const handleBlockUser = () => {
    impactLight();
    addMute.mutate(
      { type: 'pubkey', value: event.pubkey },
      {
        onSuccess: () => {
          toast({
            title: `Blocked @${displayName}`,
            description: 'Their posts and replies are hidden from you.',
          });
        },
        onError: (error) => {
          toast({
            title: 'Failed to block user',
            description: error.message,
            variant: 'destructive',
          });
        },
      },
    );
    close();
  };

  const handleUnblockUser = () => {
    removeMute.mutate(
      { type: 'pubkey', value: event.pubkey },
      {
        onSuccess: () => {
          toast({ title: `Unblocked @${displayName}` });
        },
        onError: (error) => {
          toast({
            title: 'Failed to unblock user',
            description: error.message,
            variant: 'destructive',
          });
        },
      },
    );
    close();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[85dvh] p-0 gap-0 rounded-2xl overflow-y-auto [&>button]:hidden">
        <DialogTitle className="sr-only">Post options</DialogTitle>

        {/* Post preview — delegates to the shared EmbeddedPost used by quote
            posts and reply indicators so every surface renders events the same way. */}
        <div className="p-4">
          <EmbeddedPost event={event} disableHoverCards />
        </div>

        <Separator />

        <div className="py-1">
          <MenuItem
            icon={<StickyNote className="size-5" />}
            label="View post details"
            onClick={handleViewPostDetails}
          />
          <MenuItem
            icon={<ClipboardCopy className="size-5" />}
            label="Copy Link to Post"
            onClick={handleCopyLink}
          />
          <MenuItem
            icon={<FileJson className="size-5" />}
            label="View Event JSON"
            onClick={onViewEventJson}
          />
          {user && (
            <MenuItem
              icon={<Bookmark className={cn("size-5", bookmarked && "fill-current")} />}
              label={bookmarked ? 'Remove Bookmark' : 'Bookmark'}
              onClick={handleBookmark}
            />
          )}
          {user && (
            <MenuItem
              icon={<ListPlus className="size-5" />}
              label="Add to list"
              onClick={() => { onAddToList(); }}
            />
          )}
          {user && (
            <MenuItem
              icon={isInSidebar ? <Trash2 className="size-5" /> : <PanelLeft className="size-5" />}
              label={isInSidebar ? 'Remove from sidebar' : 'Add to sidebar'}
              onClick={handleToggleSidebar}
            />
          )}
        </div>

        <Separator />

        <div className="py-1">
          {user && !isOwnPost && (
            <MenuItem
              icon={<BellOff className="size-5" />}
              label="Mute Conversation"
              onClick={handleMuteConversation}
            />
          )}
          {isOwnPost && (
            <MenuItem
              icon={<Pin className={cn("size-5", pinned && "fill-current")} />}
              label={pinned ? 'Unpin from profile' : 'Pin on profile'}
              onClick={handleTogglePin}
            />
          )}
          {isRestorable && (
            <MenuItem
              icon={<RotateCcw className="size-5" />}
              label="Restore previous version"
              onClick={onRestore}
            />
          )}
          {isOwnPost && (
            <MenuItem
              icon={<Trash2 className="size-5" />}
              label="Delete post"
              onClick={onDelete}
              destructive
            />
          )}
          {user && !isOwnPost && (
            <MenuItem
              icon={<AtSign className="size-5" />}
              label={`Mention @${displayName}`}
              onClick={onMention}
            />
          )}
        </div>

        {user && !isOwnPost && (
          <>
            <Separator />

            <div className="py-1">
              <MenuItem
                icon={<UserX className="size-5" />}
                label={userMuted ? `Unblock @${displayName}` : `Block @${displayName}`}
                onClick={userMuted ? handleUnblockUser : handleBlockUser}
                sublabel={npubShort}
              />
              <MenuItem
                icon={<VolumeX className="size-5" />}
                label={userMuted ? `Unmute @${displayName}` : `Mute @${displayName}`}
                onClick={handleMuteUser}
              />
              <MenuItem
                icon={<Flag className="size-5" />}
                label={`Report @${displayName}`}
                onClick={onReport}
                sublabel={npubShort}
                destructive
              />
            </div>
          </>
        )}

        <Separator />

        <div className="py-1">
          <Button
            variant="ghost"
            className="w-full h-auto py-3 text-[15px] font-medium text-muted-foreground hover:bg-secondary/60 rounded-none"
            onClick={close}
          >
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
