import type { NostrEvent, NPool } from '@nostrify/nostrify';
import { getZapAmountSats, getZapSenderPubkey, getTargetEventId } from '@/lib/zapHelpers';

/**
 * Minimum gap (in seconds) between consecutive events to be considered an
 * out-of-sync boundary between the page's main cluster and stragglers from
 * a stale relay.
 */
const MIN_GAP_SECONDS = 6 * 60 * 60; // 6 hours

/**
 * A gap only marks a straggler boundary when at least this fraction of the
 * page sits ABOVE it (newer). Gaps near the top of a page are normal on
 * sparse feeds and must not cut the cursor.
 */
const MIN_CLUSTER_FRACTION = 0.5;

/**
 * Fraction of a page's events (from the oldest end) treated as potential
 * stragglers when no clear gap boundary exists.
 */
const CURSOR_TAIL_FRACTION = 0.1;

/**
 * Computes a safe pagination cursor from a set of events.
 *
 * When querying multiple relays, a stale relay may return very old events
 * alongside recent ones. Using the absolute oldest timestamp as the cursor
 * would make the next page jump far into the past, skipping everything in
 * between. Two rules keep the cursor safe while always making progress:
 *
 * 1. A gap ≥ 6h with at least half the page above it is a genuine straggler
 *    boundary — the cursor sits just above the gap (the out-of-sync tail is
 *    re-fetched by the next page, not skipped).
 * 2. Otherwise the cursor is the 90th-percentile timestamp — the oldest
 *    ~10% of the page is re-fetched as a small duplicate overlap.
 *
 * An earlier version cut at the first ≥6h gap walking down from the NEWEST
 * event. On a sparse feed (e.g. follows who post once a day) that gap sits
 * right below the newest event, so the cursor collapsed to the top of the
 * page: every subsequent page re-fetched nearly the same events, the
 * visible feed grew by ~1 post per page, and the feed appeared to end after
 * a couple of pages. Both rules above always advance the cursor by at least
 * ~half/~90% of the page.
 *
 * All events are still returned and displayed — only the cursor is adjusted.
 */
export function getPaginationCursor(events: NostrEvent[]): number {
  if (events.length === 0) return Math.floor(Date.now() / 1000);
  if (events.length === 1) return events[0].created_at;

  // Sort descending (newest first).
  const sorted = events.map((e) => e.created_at).sort((a, b) => b - a);

  // Rule 1: a large gap with most of the page above it marks a straggler
  // tail — cut just above the gap.
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i] - sorted[i + 1] >= MIN_GAP_SECONDS && (i + 1) / sorted.length >= MIN_CLUSTER_FRACTION) {
      return sorted[i];
    }
  }

  // Rule 2: no clear boundary — step back 90% of the page.
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * (1 - CURSOR_TAIL_FRACTION)));
  return sorted[index];
}

/** The set of kind numbers that represent reposts (kind 6 for notes, kind 16 for everything else). */
export const REPOST_KINDS = new Set([6, 16]);

/** Check if a kind number is a repost kind (6 or 16). */
export function isRepostKind(kind: number): boolean {
  return REPOST_KINDS.has(kind);
}

/** The set of kind numbers that represent reactions. */
export const REACTION_KINDS = new Set([7]);

/** Check if a kind number is a reaction kind (7). */
export function isReactionKind(kind: number): boolean {
  return REACTION_KINDS.has(kind);
}

/** The set of kind numbers that represent zap events (Lightning + on-chain). */
export const ZAP_KINDS = new Set([9735, 8333]);

/** Check if a kind number is a zap kind (9735 Lightning or 8333 on-chain). */
export function isZapKind(kind: number): boolean {
  return ZAP_KINDS.has(kind);
}

/**
 * Returns the correct repost kind for a given event.
 * Kind 6 is only for reposting kind 1 text notes; kind 16 is for everything else.
 */
export function getRepostKind(originalEventKind: number): number {
  return originalEventKind === 1 ? 6 : 16;
}

/** Overlay describing a reaction (kind 7) made to a target event. */
export interface ReactionOverlay {
  /** The reaction event itself (used for linking to the underlying nevent). */
  event: NostrEvent;
  /** Pubkey of the person who reacted. */
  pubkey: string;
}

/** Overlay describing a zap (kind 9735 Lightning or kind 8333 on-chain). */
export interface ZapOverlay {
  /** The zap event itself (used for linking to the underlying nevent). */
  event: NostrEvent;
  /** Pubkey of the sender (resolved through P-tag / description / event.pubkey). */
  pubkey: string;
  /** Zap amount in sats. May be 0 if unparseable. */
  sats: number;
}

/** A feed item — either a direct post, a repost, a reaction, or a zap wrapping the original event. */
export interface FeedItem {
  /**
   * The event to display. For direct posts this is the post itself; for
   * reposts / reactions / zaps wrapping a note it's the target note (the
   * wrapper lives in `repostedBy` / `reactedBy` / `zappedBy`). For a
   * profile-targeted zap (no `e` tag) it's the zap event itself — see
   * `profileZapRecipient` below.
   */
  event: NostrEvent;
  /** If this item is a repost, the pubkey of the person who reposted it. */
  repostedBy?: string;
  /** If this item is a repost and we have the wrapper event, the kind 6 / 16 repost event itself (used for linking "reposted" to its nevent). */
  repostEvent?: NostrEvent;
  /** If this item is a reaction overlay, the reaction event + actor pubkey. */
  reactedBy?: ReactionOverlay;
  /** If this item is a zap overlay, the zap event + sender pubkey + amount. */
  zappedBy?: ZapOverlay;
  /**
   * If set, this item is a profile-targeted zap (a kind 9735 / 8333 event
   * with a `p` tag but no `e`/`a` tag — i.e. tipping a person, not a
   * specific note). `event` is the zap event itself and this field holds
   * the recipient pubkey from the `p` tag. NoteCard renders these with
   * the normal post layout, showing "Zapped @recipient" as a context
   * line above the amount.
   */
  profileZapRecipient?: string;
  /** Sort timestamp — uses the wrapper event's timestamp when present for correct ordering. */
  sortTimestamp: number;
}

/**
 * Use the persisted core-feed seed only while rendering a core feed query.
 * Topic and app-curated queries must start empty while their own query loads;
 * otherwise changing tabs paints unrelated cached posts under the new label.
 */
export function selectFeedItemsWithSeed<T>(
  derivedItems: T[],
  coreSeedItems: T[],
  allowCoreSeed: boolean,
): T[] {
  if (derivedItems.length > 0) return derivedItems;
  return allowCoreSeed ? coreSeedItems : derivedItems;
}

/**
 * Compute a stable React key / dedup key for a feed item. The same target
 * event can appear with multiple wrappers (a repost AND a reaction AND a
 * zap), so the key incorporates the wrapper event id when present.
 *
 * Zaps are keyed by the zap event id alone (not the target id) so that
 * the same zap rendering as a `zappedBy` overlay on one page and as a
 * `profileZapRecipient` fallback on another (because the target note
 * resolved on one page but not the other) collide during cross-page
 * dedup and only render once.
 */
export function feedItemKey(item: FeedItem): string {
  if (item.reactedBy) return `reaction-${item.reactedBy.event.id}-${item.event.id}`;
  if (item.zappedBy) return `zap-${item.zappedBy.event.id}`;
  if (item.repostedBy) return `repost-${item.repostedBy}-${item.event.id}`;
  // Profile-targeted zap — the zap event itself IS `item.event`, so its
  // id is already unique. Use the same `zap-` prefix as `zappedBy` so
  // both variants of the same zap dedup against each other.
  if (item.profileZapRecipient) return `zap-${item.event.id}`;
  return item.event.id;
}

/** d-tags reserved by NIP-51 for other purposes — hide these kind 30000 events from feeds. */
const DEPRECATED_DTAGS = new Set(['mute', 'pin', 'bookmark', 'communities']);

/** Returns true if a kind 30000 event is a deprecated/junk list that should be hidden. */
function isDeprecatedFollowSet(event: NostrEvent): boolean {
  if (event.kind !== 30000) return false;
  const dTag = event.tags.find(([n]) => n === 'd')?.[1] ?? '';
  if (DEPRECATED_DTAGS.has(dTag)) return true;
  const hasPTags = event.tags.some(([n]) => n === 'p');
  const hasTitle = event.tags.some(([n]) => n === 'title' || n === 'name');
  if (!hasPTags && !hasTitle) return true;
  return false;
}

/**
 * Returns true if a feed event should be hidden at the feed level.
 * This pre-filters events BEFORE they are rendered as NoteCards,
 * preventing unnecessary component mounts and layout shifts from
 * components that would return null.
 */
export function shouldHideFeedEvent(event: NostrEvent): boolean {
  // Known spam domains are excluded before rendering or mounting cards.
  if (isBlockedFeedDomainEvent(event)) return true;
  // Deprecated kind 30000 follow sets
  if (isDeprecatedFollowSet(event)) return true;
  // Emoji packs (kind 30030) without at least one valid emoji tag
  if (event.kind === 30030 && !event.tags.some(([n, sc, url]) => n === 'emoji' && sc && url)) return true;
  // Bird detections (kind 2473) without a Wikidata entity reference — the NIP
  // requires an `i` tag pointing at https://www.wikidata.org/entity/Q<digits>.
  if (event.kind === 2473) {
    const wikidataRe = /^https:\/\/www\.wikidata\.org\/entity\/Q\d+$/;
    if (!event.tags.some(([n, v]) => n === 'i' && typeof v === 'string' && wikidataRe.test(v))) return true;
  }
  // Birdex life lists (kind 12473) with no valid species entries — a
  // Birdex is an index over the author's kind 2473 detections, so one
  // with zero parseable `i` tags has nothing to show.
  if (event.kind === 12473) {
    const wikidataRe = /^https:\/\/www\.wikidata\.org\/entity\/Q\d+$/;
    if (!event.tags.some(([n, v]) => n === 'i' && typeof v === 'string' && wikidataRe.test(v))) return true;
  }
  // Custom constellations (kind 30621) without any valid edge tags
  if (event.kind === 30621) {
    const hasEdge = event.tags.some(([n, from, to]) => n === 'edge' && /^\d+$/.test(from ?? '') && /^\d+$/.test(to ?? ''));
    if (!hasEdge) return true;
  }
  // NIP-84 highlights (kind 9802) with no excerpt AND no source reference.
  // Either is required to have anything meaningful to render.
  if (event.kind === 9802) {
    const hasContent = event.content.trim().length > 0;
    const hasSource = event.tags.some(([n]) => n === 'a' || n === 'e' || n === 'r');
    if (!hasContent && !hasSource) return true;
  }
  // Fundraisers (kind 33863) without a title, `d`, or any `w` wallet
  // tag have nothing to render and nothing to donate to. We skip the
  // full bech32(m) check here (parseCampaign does that at the render
  // site) — a quick tag-presence gate is enough to keep blank cards
  // out of the feed without paying for address validation per event.
  if (event.kind === 33863) {
    const hasTitle = event.tags.some(([n, v]) => n === 'title' && typeof v === 'string' && v.trim().length > 0);
    const hasD = event.tags.some(([n, v]) => n === 'd' && typeof v === 'string' && v.length > 0);
    const hasWallet = event.tags.some(([n, v]) => n === 'w' && typeof v === 'string' && v.length > 0);
    if (!hasTitle || !hasD || !hasWallet) return true;
  }
  // Love Lists (kind 15683, see NIP.md) with no `p` tags — an emptied list
  // has no hearts to show on its paper card.
  if (event.kind === 15683 && !event.tags.some(([n, v]) => n === 'p' && v)) return true;
  return false;
}

/**
 * Domains used by Mastodon / ActivityPub bridges. Events that appear to be
 * authored by or relayed through these domains are dropped from the default
 * global feeds. Subdomains are matched automatically.
 */
const MASTODON_BRIDGE_DOMAINS = new Set([
  'mostr.pub',
]);

/** Domains whose NIP-05 accounts are excluded from the default feed. */
export const BLOCKED_FEED_DOMAINS = new Set([
  'nostrmag.com',
]);

/** Returns true when a hostname is exactly, or a subdomain of, a blocked domain. */
function isBlockedFeedHost(host: string): boolean {
  const lower = host.toLowerCase().replace(/^\.+/, '');
  for (const domain of BLOCKED_FEED_DOMAINS) {
    if (lower === domain || lower.endsWith(`.${domain}`)) return true;
  }
  return false;
}

/** Returns true when an identifier contains a blocked NIP-05 domain. */
export function isBlockedFeedDomainIdentifier(value: string): boolean {
  const lower = value.toLowerCase();
  const atIndex = lower.lastIndexOf('@');
  if (atIndex >= 0 && isBlockedFeedHost(lower.slice(atIndex + 1).split(/[/?#]/, 1)[0])) {
    return true;
  }
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      return isBlockedFeedHost(new URL(lower).hostname);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Link hosts used by coordinated crypto-airdrop phishing ("wallet snapshot",
 * "claim your SOL/ETH") campaigns. These are hostile payload pages, not
 * publishers: a post that links to one is spam regardless of who wrote it, so
 * the link itself — not an `@handle` — is the marker.
 *
 * Keep this list short and hostile-only. Unlike `BLOCKED_FEED_DOMAINS` (which
 * only matches account handles), a match here hides the whole post, so one
 * false positive removes legitimate content everywhere. Subdomains match
 * automatically, so list the registrable domain.
 */
export const PHISHING_LINK_DOMAINS = new Set([
  'solhub.cc',
  'evmnest.cc',
]);

/**
 * Words that mark a post as a *warning* about a scam rather than a copy of it.
 * A warning is exempt from the content-domain check.
 */
const PHISHING_WARNING_PATTERN = /\b(?:scam|phish\w*|fake|fraud|malicious|warning|beware|do not (?:click|connect|visit)|don['’]t (?:click|connect|visit)|report\w*)\b/iu;

/**
 * Anything that looks like a host in free text: with or without a scheme, with
 * an optional path/query. Deliberately permissive — the host is only acted on
 * when it matches a known-bad domain, so a false parse is harmless.
 *
 * Bounded input matters: the nested quantifier is polynomial on a long
 * dot-free token (64 KB of `a` takes seconds), and event content is
 * attacker-controlled.
 */
const CONTENT_HOST_PATTERN = /(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?::\d+)?(?:\/[^\s]*)?/giu;
const MAX_HOST_SCAN_LENGTH = 8_000;

/** True when a hostname is, or is a subdomain of, a known phishing domain. */
function isPhishingHost(host: string): boolean {
  for (const domain of PHISHING_LINK_DOMAINS) {
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

/**
 * Extract hostnames referenced in an event body (scheme optional).
 * Defanged spellings (`solhub[.]cc`, full-width dots) are normalized so a
 * copy-paste warning or evasion still resolves to the same host.
 */
export function getContentLinkHosts(content: string): string[] {
  // Fold look-alike letters first: the host pattern only matches ASCII, so a
  // Cyrillic "о" in `sоlhub.cc` would otherwise hide the link entirely.
  const body = normalizeHomoglyphs(
    content.slice(0, MAX_HOST_SCAN_LENGTH).replace(/\[\.\]|\(\.\)|。/gu, '.'),
  );
  if (!body.includes('.')) return [];

  const hosts: string[] = [];
  for (const match of body.matchAll(CONTENT_HOST_PATTERN)) {
    const raw = match[0].replace(/[)\].,;:!?'"]+$/, '');
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      hosts.push(normalizeHomoglyphs(new URL(withScheme).hostname.toLowerCase()));
    } catch {
      // Not a usable URL — ignore.
    }
  }
  return hosts;
}

/**
 * Returns true when an event body links to a known phishing domain.
 * A rotating subdomain cannot evade this: suffix matching is intentional.
 *
 * Posts that warn about the domain are deliberately exempt — in an attacked
 * thread the "do not click solhub.cc" reply is the most useful one there is.
 */
export function isPhishingLinkEvent(event: NostrEvent): boolean {
  if (!event.content) return false;
  if (PHISHING_WARNING_PATTERN.test(event.content)) return false;
  return getContentLinkHosts(event.content).some(isPhishingHost);
}

/** Returns true when an event directly carries a blocked account/domain marker. */
export function isBlockedFeedDomainEvent(event: NostrEvent): boolean {
  if (event.tags.some(([name, ...values]) =>
    (name === 'nip05' || name === 'proxy') && values.some((value) => isBlockedFeedDomainIdentifier(value)))) {
    return true;
  }
  // Phishing links are the one content-level exception: the URL is the payload.
  // NIP-92/NIP-73 reference tags carry links too, so check those as well.
  if (isPhishingLinkEvent(event)) return true;
  if (event.tags.some(([name, value]) =>
    (name === 'r' || name === 'u') && typeof value === 'string'
    && getContentLinkHosts(value).some(isPhishingHost))) {
    return true;
  }
  // Otherwise a normal post may link to a blocked-domain article; only
  // account-shaped handles are treated as an author marker here. Author NIP-05
  // metadata is checked separately by useFeed.
  return event.content.split(/\s+/).some((value) => value.includes('@') && isBlockedFeedDomainIdentifier(value));
}

/** Resolve blocked feed authors from their kind-0 NIP-05 metadata. */
export function getBlockedFeedAuthorPubkeys(metadataEvents: NostrEvent[]): Set<string> {
  const blocked = new Set<string>();
  for (const metadata of metadataEvents) {
    if (metadata.kind !== 0) continue;
    try {
      const content: unknown = JSON.parse(metadata.content);
      if (typeof content !== 'object' || content === null) continue;
      const nip05 = (content as { nip05?: unknown }).nip05;
      if (typeof nip05 === 'string' && isBlockedFeedDomainIdentifier(nip05)) {
        blocked.add(metadata.pubkey);
      }
    } catch {
      // Invalid profile metadata cannot identify a blocked author.
    }
  }
  return blocked;
}

/** Returns true if a hostname belongs to a known Mastodon/ActivityPub bridge. */
function isMastodonBridgeHost(host: string): boolean {
  const lower = host.toLowerCase();
  for (const domain of MASTODON_BRIDGE_DOMAINS) {
    if (lower === domain || lower.endsWith(`.${domain}`)) return true;
  }
  return false;
}

/**
 * Returns true if a value looks like a bridged ActivityPub identifier:
 * - NIP-05 / ActivityPub handle style: user@domain or user@subdomain.mostr.pub
 * - URL style: https://mostr.pub/... or https://subdomain.mostr.pub/...
 */
function isMastodonBridgeIdentifier(value: string): boolean {
  const lower = value.toLowerCase();
  // NIP-05 / ActivityPub handle style: user@domain
  const atIndex = lower.lastIndexOf('@');
  if (atIndex > 0) {
    const host = lower.slice(atIndex + 1);
    if (host && isMastodonBridgeHost(host)) return true;
  }
  // URL style
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      if (isMastodonBridgeHost(new URL(lower).hostname)) return true;
    } catch {
      // ignore invalid URLs
    }
  }
  return false;
}

/**
 * Returns true if an event appears to be authored by or relayed through a
 * Mastodon/ActivityPub bridge (e.g. mostr.pub).
 *
 * Detects:
 * - NIP-48 proxy tags with protocol "activitypub"
 * - Proxy tag URIs / values that reference a known bridge domain
 * - Tag values containing a NIP-05-style identifier ending in a bridge domain
 */
export function isMastodonBridgeEvent(event: NostrEvent): boolean {
  // NIP-48 proxy tag: ["proxy", "<uri>", "<protocol>"]
  const proxyTag = event.tags.find(([name]) => name === 'proxy');
  if (proxyTag) {
    const protocol = proxyTag[2]?.toLowerCase();
    if (protocol === 'activitypub') return true;
    for (let i = 1; i < proxyTag.length; i++) {
      const value = proxyTag[i];
      if (typeof value === 'string' && isMastodonBridgeIdentifier(value)) return true;
    }
  }
  // Defensive scan of string tag values for bridge identifiers (e.g. an
  // author handle embedded as user@mostr.pub). This is intentionally narrow:
  // it only matches known bridge domains, so normal mentions/links are fine.
  for (const tag of event.tags) {
    for (const value of tag.slice(1)) {
      if (typeof value === 'string' && isMastodonBridgeIdentifier(value)) return true;
    }
  }
  return false;
}

/**
 * Coordinated copy-paste campaigns are common on public relays. We only
 * suppress a cluster when several distinct accounts publish the same
 * promotional note in a short period. This deliberately does not publish a
 * mute list or attempt to delete another author's event: it is a local feed
 * quality decision that stays conservative around legitimate coordination.
 */
const COORDINATED_SPAM_WINDOW_SECONDS = 24 * 60 * 60;
const COORDINATED_SPAM_MIN_AUTHORS = 4;
const COORDINATED_SPAM_HIGH_VOLUME_AUTHORS = 8;
const COORDINATED_SPAM_MIN_CONTENT_LENGTH = 40;
const COORDINATED_SPAM_MAX_CONTENT_LENGTH = 8_000;
// Templated campaigns rotate one line ("Claim now:" / "Verify here:" / "Check
// eligibility:") and one link per copy, so exact-body grouping undercounts
// them. Near-duplicate clustering needs enough shared vocabulary to mean
// something, and a plagiarism-style threshold keeps unrelated short posts out.
const SPAM_TEMPLATE_MIN_TOKENS = 6;
const SPAM_TEMPLATE_MIN_SIMILARITY = 0.6;
// Airdrop bait used to qualify a cluster. These are the words every fake-claim
// page has to use, so they pair with the link/reply-farming signals without
// hiding ordinary coordinated posts that merely share wording.
const SPAM_BAIT_PATTERN = /\b(?:airdrop|allocations?|claim|distribution|eligib\w*|reward|snapshot|whitelist)\b/iu;
// Reply-farming burst: one host, many nameless keys, each replying to a
// different target, inside a few minutes. This is the signature that separates
// a campaign from several people sharing the same article over a day.
const SPAM_BURST_WINDOW_SECONDS = 15 * 60;
const SPAM_BURST_MIN_AUTHORS = 4;
const SPAM_BURST_MIN_TARGETS = 3;
// Burst copies are often shorter than the exact-copy floor ("Claim now: x.cc").
const SPAM_BURST_MIN_CONTENT_LENGTH = 12;
// Cap cluster search cost; beyond this the pass degrades to "not clustered"
// rather than spending main-thread time on an attacker-sized batch.
const SPAM_TEMPLATE_MAX_CLUSTERS = 500;
// "Claim now: <link>" / "Scan wallet: <host>" — the imperative label plus a
// bare host is what fake-claim copy looks like and what ordinary links do not.
// Combined with bait vocabulary it is a per-event campaign marker.
const LINK_CTA_PATTERN = /:\s*(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,24}(?:[/?#]\S*)?/iu;
// Registrable-domain suffixes that are themselves two labels, so host grouping
// does not lump unrelated sites under "co.uk".
const MULTI_PART_SUFFIXES = new Set([
  'ac.uk', 'co.jp', 'co.kr', 'co.nz', 'co.uk', 'co.za', 'com.au', 'com.br',
  'com.mx', 'com.tr', 'gov.uk', 'net.au', 'org.au', 'org.uk',
]);
// Explicit Unicode code-point denylist: combining/invisible characters are
// intentionally matched individually to prevent trivial spam-text evasion.
// eslint-disable-next-line no-misleading-character-class
const INVISIBLE_TEXT_CHARACTERS = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const HASHTAG_PATTERN = /(?:^|\s)#([\p{L}\p{N}_-]+)/gu;
const URL_PATTERN = /https?:\/\/[^\s]+/giu;

/**
 * Latin look-alikes used to disguise campaign copy and domains (Cyrillic "о"
 * for "o", Greek "ρ" for "p", …). Ditto shipped the same defence as "look-alike
 * letters". Normalizing before matching means `sоlhub.cc` and `clаim` compare
 * equal to their Latin forms; display text is never touched.
 */
const HOMOGLYPHS: Record<string, string> = {
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'к': 'k', 'м': 'm', 'н': 'h',
  'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x', 'ѕ': 's',
  'і': 'i', 'ї': 'i', 'ј': 'j', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w', 'ӏ': 'l',
  'ɡ': 'g', 'α': 'a', 'β': 'b', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v',
  'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ϲ': 'c', 'ϳ': 'j',
  'ı': 'i', 'ℓ': 'l', 'ⅼ': 'l',
};
const HOMOGLYPH_PATTERN = new RegExp(`[${Object.keys(HOMOGLYPHS).join('')}]`, 'gu');

/** Fold Latin look-alikes to their ASCII letter. */
export function normalizeHomoglyphs(value: string): string {
  return value.replace(HOMOGLYPH_PATTERN, (character) => HOMOGLYPHS[character] ?? character);
}

/** Normalize harmless formatting differences without merging different posts. */
export function normalizeFeedSpamContent(content: string): string {
  return normalizeHomoglyphs(
    content
      .normalize('NFKC')
      .replace(INVISIBLE_TEXT_CHARACTERS, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase(),
  );
}

function hasPromotionalSpamSignal(content: string): boolean {
  const hashtags = content.match(HASHTAG_PATTERN) ?? [];
  const urls = content.match(URL_PATTERN) ?? [];
  return hashtags.length >= 3 || /#solana\b/iu.test(content) || urls.length >= 2;
}

/**
 * Word-token set for template clustering. Links, handles, punctuation and
 * numbers are dropped so a rotating URL or claim ID cannot break the match.
 */
function spamTemplateTokens(content: string): Set<string> {
  return new Set(
    normalizeFeedSpamContent(content)
      .replace(URL_PATTERN, ' ')
      .replace(/[^\p{L}]+/gu, ' ')
      .split(' ')
      .filter((token) => token.length >= 3),
  );
}

/** Jaccard similarity of two token sets (0 = unrelated, 1 = identical). */
function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared++;
  }
  return shared / (a.size + b.size - shared);
}

/**
 * Distinct reply targets an event addresses. Only `e` tags count: a single
 * ordinary reply carries two `e` tags (root + parent) but two `p` tags as well,
 * so counting `p` made every reply look like it targeted many people.
 */
function spamTargets(event: NostrEvent): string[] {
  return event.tags
    .filter(([name]) => name === 'e')
    .map(([, value]) => value)
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
}

/** Names a campaign every copy shares: at least half link, at least half bait. */
function isAirdropCampaign(events: NostrEvent[]): boolean {
  if (events.length === 0) return false;
  // Bare-domain copy (`Claim now: ai.solhub.cc`) is the common form on Nostr,
  // so "has a link" must use the same extractor that finds hosts.
  const linked = events.filter((event) => getContentLinkHosts(event.content).length > 0).length;
  const bait = events.filter((event) => SPAM_BAIT_PATTERN.test(event.content)).length;
  return linked * 2 >= events.length && bait * 2 >= events.length;
}

/** Reduce a hostname to its registrable domain (e.g. ai.solhub.cc → solhub.cc). */
function registrableHost(host: string): string {
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_PART_SUFFIXES.has(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}

/**
 * Remove coordinated exact-copy spam from a single relay response.
 *
 * A note is hidden only when its normalized body is shared by at least four
 * distinct authors in 24 hours *and* carries a strong promotion signal (three
 * hashtags, #solana, or two links). An unusually large eight-author campaign
 * is also suppressed even without those markers. Short messages are ignored
 * so ordinary phrases, quotes, and event announcements remain visible.
 *
 * The same window is then clustered by near-duplicate wording (see
 * `spamTemplateTokens`) and by shared link host (see `SPAM_BURST_WINDOW_SECONDS`),
 * which is how rotated "Claim now: <link>" copy from throwaway keys is caught.
 * A cluster hides only when four or more distinct authors are involved and the
 * copies carry a claim link plus airdrop bait, or — for the host burst — when
 * the same host is pushed at three or more different targets within minutes.
 */
function applySpamFilters(
  events: NostrEvent[],
  now: number,
  options: { protectedPubkeys?: ReadonlySet<string> },
): NostrEvent[] {
  const protectedPubkeys = options.protectedPubkeys ?? new Set<string>();
  const groups = new Map<string, NostrEvent[]>();
  const candidates: NostrEvent[] = [];

  for (const event of events) {
    // NIP-22 comments (1111) are reply content too; a campaign can just use
    // the other reply convention to bypass a kind-1-only check.
    if ((event.kind !== 1 && event.kind !== 1111) || now - event.created_at > COORDINATED_SPAM_WINDOW_SECONDS) continue;
    const normalized = normalizeFeedSpamContent(event.content);
    if (normalized.length < COORDINATED_SPAM_MIN_CONTENT_LENGTH || normalized.length > COORDINATED_SPAM_MAX_CONTENT_LENGTH) continue;
    candidates.push(event);
    const group = groups.get(normalized);
    if (group) group.push(event);
    else groups.set(normalized, [event]);
  }

  const hiddenIds = new Set<string>();
  // People you follow are never hidden as campaign members.
  const markHidden = (event: NostrEvent) => {
    if (!protectedPubkeys.has(event.pubkey)) hiddenIds.add(event.id);
  };
  for (const [normalized, group] of groups) {
    const authorCount = new Set(group.map((event) => event.pubkey)).size;
    if (authorCount < COORDINATED_SPAM_MIN_AUTHORS) continue;
    if (hasPromotionalSpamSignal(normalized) || authorCount >= COORDINATED_SPAM_HIGH_VOLUME_AUTHORS) {
      for (const event of group) markHidden(event);
    }
  }

  // Second pass: templated variants that share wording but not an exact body.
  const clusters: Array<{ tokens: Set<string>; events: NostrEvent[] }> = [];
  for (const event of candidates) {
    const tokens = spamTemplateTokens(event.content);
    if (tokens.size < SPAM_TEMPLATE_MIN_TOKENS) continue;
    if (clusters.length >= SPAM_TEMPLATE_MAX_CLUSTERS) break;
    const cluster = clusters.find((candidate) =>
      jaccardSimilarity(candidate.tokens, tokens) >= SPAM_TEMPLATE_MIN_SIMILARITY);
    if (cluster) {
      cluster.events.push(event);
      for (const token of tokens) cluster.tokens.add(token);
    } else {
      clusters.push({ tokens, events: [event] });
    }
  }

  for (const cluster of clusters) {
    const authorCount = new Set(cluster.events.map((event) => event.pubkey)).size;
    if (authorCount < COORDINATED_SPAM_MIN_AUTHORS) continue;
    // Wording alone is not enough: eight people paraphrasing one headline in a
    // day is a busy topic, not a campaign. Keep the link + bait requirement.
    if (!isAirdropCampaign(cluster.events)) continue;
    for (const event of cluster.events) markHidden(event);
  }

  // Third pass: burst reply-farming. Copy rotates freely and can spread across
  // several throwaway domains, but a handful of fresh keys cannot hide that
  // each one targets a different person inside a few minutes with CTA + bait.
  //
  // Burst candidates deliberately ignore the exact-copy length floor/ceiling:
  // `Claim now: x.xyz` is 20 characters, and padding a copy past 8 KB would
  // otherwise exempt it from every pass.
  const burst = events.filter((event) =>
    (event.kind === 1 || event.kind === 1111)
    && now - event.created_at <= SPAM_BURST_WINDOW_SECONDS
    && normalizeFeedSpamContent(event.content).length >= SPAM_BURST_MIN_CONTENT_LENGTH);

  // Group by the host the copy pushes, so unrelated CTA posts in the same
  // window are not hidden together.
  const ctaGroups = new Map<string, NostrEvent[]>();
  for (const event of burst) {
    if (!SPAM_BAIT_PATTERN.test(event.content) || !LINK_CTA_PATTERN.test(event.content)) continue;
    for (const host of new Set(getContentLinkHosts(event.content).map(registrableHost))) {
      const group = ctaGroups.get(host);
      if (group) group.push(event);
      else ctaGroups.set(host, [event]);
    }
  }

  for (const group of ctaGroups.values()) {
    if (new Set(group.map((event) => event.pubkey)).size < SPAM_BURST_MIN_AUTHORS) continue;
    if (new Set(group.flatMap(spamTargets)).size < SPAM_BURST_MIN_TARGETS) continue;
    for (const event of group) markHidden(event);
  }

  // Fourth pass: one host pushed by many keys at many targets inside the burst.
  const byHost = new Map<string, NostrEvent[]>();
  for (const event of burst) {
    const hosts = new Set(getContentLinkHosts(event.content).map(registrableHost));
    for (const host of hosts) {
      const group = byHost.get(host);
      if (group) group.push(event);
      else byHost.set(host, [event]);
    }
  }

  for (const group of byHost.values()) {
    if (group.length < SPAM_BURST_MIN_AUTHORS) continue;
    const authorCount = new Set(group.map((event) => event.pubkey)).size;
    if (authorCount < SPAM_BURST_MIN_AUTHORS) continue;
    const targets = new Set(group.flatMap(spamTargets));
    if (targets.size < SPAM_BURST_MIN_TARGETS) continue;
    if (!isAirdropCampaign(group)) continue;
    for (const event of group) markHidden(event);
  }

  return hiddenIds.size === 0 ? events : events.filter((event) => !hiddenIds.has(event.id));
}

/**
 * Split events into what may render and what was filtered as spam, so the UI
 * can fold the hidden set behind a "show" affordance instead of deleting it
 * silently. Phishing-link events and coordinated campaigns are both included
 * in `hidden`.
 */
export interface CommentSpamPartition {
  visible: NostrEvent[];
  hidden: NostrEvent[];
}

/**
 * Spam filter for reply/comment trees. Feeds hide blocked events before
 * rendering, but a reply list queries its targets directly, so the same
 * checks have to run on the fetched events or phishing replies render anyway.
 *
 * `protectedPubkeys` (the viewer's follow list) are never hidden as part of a
 * coordinated campaign: a false positive on a real person is worse than one
 * spam reply surviving.
 */
export function filterCoordinatedDuplicateSpamEvents(
  events: NostrEvent[],
  now = Math.floor(Date.now() / 1000),
  options: { protectedPubkeys?: ReadonlySet<string> } = {},
): NostrEvent[] {
  return applySpamFilters(events, now, options);
}

export function partitionCommentSpamEvents(
  events: NostrEvent[],
  now = Math.floor(Date.now() / 1000),
  options: { protectedPubkeys?: ReadonlySet<string> } = {},
): CommentSpamPartition {
  const domainVisible = events.filter((event) => !shouldHideFeedEvent(event));
  const visible = applySpamFilters(domainVisible, now, options);
  const visibleIds = new Set(visible.map((event) => event.id));
  return {
    visible,
    hidden: events.filter((event) => !visibleIds.has(event.id)),
  };
}

/** Filtered-only view, for call sites that do not offer a reveal affordance. */
export function filterCommentSpamEvents(
  events: NostrEvent[],
  now = Math.floor(Date.now() / 1000),
  options: { protectedPubkeys?: ReadonlySet<string> } = {},
): NostrEvent[] {
  return partitionCommentSpamEvents(events, now, options).visible;
}

/**
 * Turn a list of raw events into FeedItems, unwrapping reposts /
 * reactions / zaps so that the target event becomes the FeedItem's
 * primary `event` and the wrapper is surfaced as an overlay
 * (repostedBy / reactedBy / zappedBy). Any wrapper whose target
 * isn't in `events` is fetched in a single batched query.
 *
 * Used by every feed hook (home, profile, custom tab) so that reactions
 * and zaps render consistently — as a header over the target post,
 * never as a standalone activity card.
 */
export async function buildFeedItems(
  events: NostrEvent[],
  nostr: NPool,
  signal: AbortSignal,
): Promise<FeedItem[]> {
  const now = Math.floor(Date.now() / 1000);
  const items: FeedItem[] = [];
  const filteredEvents = filterCoordinatedDuplicateSpamEvents(events, now);

  // Map of target-event id → list of wrappers that need it. A single
  // target can have multiple wrappers (e.g. several reactions to one
  // post), so we store an array. Zap wrappers carry an optional
  // `recipientPubkey` (from the `p` tag) so that if the target note
  // can't be resolved, we can still surface the zap as a standalone
  // profile-zap card rather than silently dropping it.
  type PendingWrapper =
    | { type: 'repost'; event: NostrEvent }
    | { type: 'reaction'; event: NostrEvent }
    | { type: 'zap'; event: NostrEvent; recipientPubkey?: string };
  const missingTargets = new Map<string, PendingWrapper[]>();

  const queueMissing = (id: string, wrapper: PendingWrapper) => {
    const existing = missingTargets.get(id);
    if (existing) existing.push(wrapper);
    else missingTargets.set(id, [wrapper]);
  };

  // Index events by id so we can resolve targets that arrived in the
  // same page without an extra query.
  const eventsById = new Map<string, NostrEvent>();
  for (const ev of filteredEvents) eventsById.set(ev.id, ev);

  for (const ev of filteredEvents) {
    if (isRepostKind(ev.kind)) {
      // Kind 6 / 16 — repost. Prefer the embedded JSON; fall back to
      // resolving the `e` tag.
      const embedded = parseRepostContent(ev);
      if (embedded && embedded.created_at <= now) {
        items.push({ event: embedded, repostedBy: ev.pubkey, repostEvent: ev, sortTimestamp: ev.created_at });
        continue;
      }
      const targetId = getTargetEventId(ev);
      if (!targetId) continue;
      const resolved = eventsById.get(targetId);
      if (resolved && resolved.created_at <= now) {
        items.push({ event: resolved, repostedBy: ev.pubkey, repostEvent: ev, sortTimestamp: ev.created_at });
      } else {
        queueMissing(targetId, { type: 'repost', event: ev });
      }
    } else if (isReactionKind(ev.kind)) {
      // Kind 7 — reaction. The target is in the last `e` tag (NIP-25).
      const eTags = ev.tags.filter(([n]) => n === 'e');
      const targetId = eTags[eTags.length - 1]?.[1];
      if (!targetId) continue;
      const resolved = eventsById.get(targetId);
      if (resolved && resolved.created_at <= now) {
        items.push({
          event: resolved,
          reactedBy: { event: ev, pubkey: ev.pubkey },
          sortTimestamp: ev.created_at,
        });
      } else {
        queueMissing(targetId, { type: 'reaction', event: ev });
      }
    } else if (isZapKind(ev.kind)) {
      // Kind 9735 Lightning receipt or kind 8333 on-chain attestation.
      const targetId = getTargetEventId(ev);
      const recipientPubkey = ev.tags.find(([n]) => n === 'p')?.[1];
      if (!targetId) {
        // No `e` tag — this is a profile-targeted zap (tipping a person,
        // not a specific note). Surface as a standalone card with the
        // recipient as the target. Without a `p` tag we have nothing
        // to render, so drop it.
        if (!recipientPubkey) continue;
        items.push({
          event: ev,
          profileZapRecipient: recipientPubkey,
          sortTimestamp: ev.created_at,
        });
        continue;
      }
      const senderPubkey = getZapSenderPubkey(ev);
      const sats = getZapAmountSats(ev);
      const resolved = eventsById.get(targetId);
      if (resolved && resolved.created_at <= now) {
        items.push({
          event: resolved,
          zappedBy: { event: ev, pubkey: senderPubkey, sats },
          sortTimestamp: ev.created_at,
        });
      } else {
        // Target note isn't in this page. Queue it for the batched
        // fetch below; if that also fails to resolve the note, the
        // zap falls back to a profile-zap card so the user sees the
        // activity regardless of whether the target note is reachable.
        queueMissing(targetId, { type: 'zap', event: ev, recipientPubkey });
      }
    } else {
      // Direct post — kind 1, 1068, etc.
      items.push({ event: ev, sortTimestamp: ev.created_at });
    }
  }

  // Single batched fetch for all missing target events.
  if (missingTargets.size > 0) {
    const resolvedIds = new Set<string>();
    try {
      const ids = [...missingTargets.keys()];
      const originals = await nostr.query(
        [{ ids, limit: ids.length }],
        { signal },
      );
      for (const original of originals) {
        if (original.created_at > now) continue;
        const wrappers = missingTargets.get(original.id);
        if (!wrappers) continue;
        resolvedIds.add(original.id);
        for (const w of wrappers) {
          if (w.type === 'repost') {
            items.push({ event: original, repostedBy: w.event.pubkey, repostEvent: w.event, sortTimestamp: w.event.created_at });
          } else if (w.type === 'reaction') {
            items.push({
              event: original,
              reactedBy: { event: w.event, pubkey: w.event.pubkey },
              sortTimestamp: w.event.created_at,
            });
          } else {
            items.push({
              event: original,
              zappedBy: {
                event: w.event,
                pubkey: getZapSenderPubkey(w.event),
                sats: getZapAmountSats(w.event),
              },
              sortTimestamp: w.event.created_at,
            });
          }
        }
      }
    } catch {
      // timeout or abort — fall through to the zap fallback below.
      // Reposts/reactions without a resolvable target are still dropped
      // (there's no meaningful standalone render for them), but zaps
      // can stand on their own as profile-zap cards.
    }

    // Zap fallback: any zap whose target note couldn't be resolved
    // (either because the batched query failed or because the relay
    // doesn't have the note) still surfaces as a standalone profile-zap
    // card. The user sees the zap activity instead of silently losing it.
    for (const [targetId, wrappers] of missingTargets) {
      if (resolvedIds.has(targetId)) continue;
      for (const w of wrappers) {
        if (w.type !== 'zap') continue;
        if (!w.recipientPubkey) continue;
        items.push({
          event: w.event,
          profileZapRecipient: w.recipientPubkey,
          sortTimestamp: w.event.created_at,
        });
      }
    }
  }

  return items;
}

/**
 * Deduplicate FeedItems by event id. Direct posts win over any
 * overlay (repost / reaction / zap), so the user sees the original
 * once with full action buttons rather than as a passive overlay.
 * Returns items sorted newest-first by sortTimestamp.
 */
export function dedupeFeedItems(items: FeedItem[]): FeedItem[] {
  const seen = new Map<string, FeedItem>();
  for (const item of items) {
    const existing = seen.get(item.event.id);
    const isDirect = !item.repostedBy && !item.reactedBy && !item.zappedBy && !item.profileZapRecipient;
    if (!existing) {
      seen.set(item.event.id, item);
    } else if (isDirect && (existing.repostedBy || existing.reactedBy || existing.zappedBy || existing.profileZapRecipient)) {
      seen.set(item.event.id, item);
    }
  }
  return Array.from(seen.values()).sort((a, b) => b.sortTimestamp - a.sortTimestamp);
}

/**
 * Tries to parse the original event from a kind 6 or kind 16 repost's content.
 * Returns undefined if the content is empty or not valid JSON.
 */
export function parseRepostContent(repost: NostrEvent): NostrEvent | undefined {
  if (!repost.content || repost.content.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(repost.content);
    if (parsed && typeof parsed === 'object' && parsed.id && parsed.pubkey && parsed.kind !== undefined) {
      return parsed as NostrEvent;
    }
  } catch {
    // invalid JSON
  }
  return undefined;
}
