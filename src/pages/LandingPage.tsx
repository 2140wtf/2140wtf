import { writeClipboardText } from '@/lib/clipboard';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Check, Copy, Loader2, Palette } from 'lucide-react';
import { nip19 } from 'nostr-tools';
import type { NostrEvent } from '@nostrify/nostrify';
import { useNostr } from '@nostrify/react';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';


import { CalendarEventContent } from '@/components/CalendarEventContent';
import { ClassifiedListingContent } from '@/components/ClassifiedListingContent';
import { PwaInstallButton } from '@/components/PwaInstallButton';
import { ANDROID_APK_DOWNLOAD_URL, ANDROID_APK_RELEASES_URL, ApkDownloadLink } from '@/components/ApkDownloadLink';
import { useToast } from '@/hooks/useToast';
import { dedupeNip99Listings, isArtListing, NIP99_CLASSIFIED_KIND } from '@/lib/nip99';
import {
  calendarEventEndEpoch,
  calendarEventStartEpoch,
  KIND_CALENDAR_DATE,
  parseCalendarEvent,
} from '@/lib/nip29';

/** The canonical 2140.wtf Nostr account. */
const TWO140_NPUB = 'npub1lwsmhk9t2le9see32l006khunnk6qpxxs30enke3d8lykcd6wstqegy86j';

/**
 * SHA-256 fingerprint of the Android release signing certificate
 * (`android/app/2140wtf.keystore`). Published so anyone sideloading the APK
 * can verify authenticity: `apksigner verify --print-certs app.apk` must
 * match. Every update is signed with this same key — a mismatch means the
 * APK did not come from us. Never changes; if the key is ever rotated the
 * old app can no longer be updated.
 */
const ANDROID_CERT_SHA256 = 'A1:42:32:26:8A:54:33:56:E2:23:A4:F9:AE:3B:17:1D:CE:35:1F:DD:3C:AC:FC:71:58:B7:0B:57:09:A3:28:68';

const TWO140_PUBKEY = (() => {
  try {
    const decoded = nip19.decode(TWO140_NPUB);
    if (decoded.type === 'npub') return decoded.data as string;
  } catch {
    // ignore invalid npub
  }
  return '';
})();

const CALENDAR_KINDS = [31922, 31923];
const QUERY_TIMEOUT_MS = 15_000;

function getTag(event: NostrEvent, name: string): string | undefined {
  return event.tags.find(([n]) => n === name)?.[1];
}

function useAuthorNip99Listings(pubkey: string, limit = 3) {
  const { nostr } = useNostr();

  const { data: events = [], isLoading } = useQuery<NostrEvent[]>({
    queryKey: ['landing-nip99', pubkey],
    queryFn: async ({ signal }) => {
      if (!pubkey) return [];
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
      signal?.addEventListener('abort', () => controller.abort(), { once: true });
      try {
        return await nostr.query(
          [{ kinds: [NIP99_CLASSIFIED_KIND], authors: [pubkey], limit: 12 }],
          { signal: controller.signal },
        );
      } finally {
        clearTimeout(timeoutId);
      }
    },
    enabled: !!pubkey,
    staleTime: 2 * 60 * 1000,
  });

  const listings = useMemo(
    () => dedupeNip99Listings(events).filter((l) => isArtListing(l) && l.status === 'active').slice(0, limit),
    [events, limit],
  );

  return { listings, isLoading };
}

function useAuthorCalendarEvents(pubkey: string, limit = 3) {
  const { nostr } = useNostr();

  const { data: events = [], isLoading } = useQuery<NostrEvent[]>({
    queryKey: ['landing-events', pubkey],
    queryFn: async ({ signal }) => {
      if (!pubkey) return [];
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
      signal?.addEventListener('abort', () => controller.abort(), { once: true });
      try {
        return await nostr.query(
          [{ kinds: CALENDAR_KINDS, authors: [pubkey], limit: 20 }],
          { signal: controller.signal },
        );
      } finally {
        clearTimeout(timeoutId);
      }
    },
    enabled: !!pubkey,
    staleTime: 2 * 60 * 1000,
  });

  const items = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    const latest = new Map<string, NostrEvent>();
    for (const event of events) {
      const dTag = getTag(event, 'd');
      if (!dTag) continue;
      const key = `${event.pubkey}:${dTag}`;
      const existing = latest.get(key);
      if (!existing) {
        latest.set(key, event);
      } else if (event.kind === 31923 && existing.kind !== 31923) {
        latest.set(key, event);
      } else if (event.kind === existing.kind && event.created_at > existing.created_at) {
        latest.set(key, event);
      }
    }

    return Array.from(latest.values())
      .flatMap((event) => {
        const parsed = parseCalendarEvent(event);
        return parsed ? [{ event, parsed }] : [];
      })
      .filter(({ parsed }) => {
        // Timed events stay start-based; a date-only event runs through the
        // end of its start day. Never parse `start` with parseInt here — a
        // date string like "2026-12-11" would become the year 2026.
        const upcomingFrom =
          parsed.kind === KIND_CALENDAR_DATE
            ? calendarEventEndEpoch(parsed)
            : calendarEventStartEpoch(parsed);
        return upcomingFrom >= now;
      })
      .sort((a, b) => calendarEventStartEpoch(a.parsed) - calendarEventStartEpoch(b.parsed))
      .slice(0, limit)
      .map(({ event }) => event);
  }, [events, limit]);

  return { events: items, isLoading };
}

function LandingEmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--2140-border)] bg-[var(--2140-surface)] p-8 text-center">
      <p className="text-[var(--2140-muted)]">{message}</p>
    </div>
  );
}

function SectionSpinner() {
  return (
    <div className="flex justify-center py-12">
      <Loader2 className="size-6 animate-spin text-[var(--2140-muted)]" />
    </div>
  );
}

/** 2140.wtf branded landing page, based on the Open Design home-page concept. */
export function LandingPage() {
  const { listings: artListings, isLoading: artLoading } = useAuthorNip99Listings(TWO140_PUBKEY, 3);
  const { events: calendarEvents, isLoading: eventsLoading } = useAuthorCalendarEvents(TWO140_PUBKEY, 3);

  return (
    <div className="min-h-full text-[var(--2140-fg)]">
      {/* Hero */}
      <section className="border-b border-[var(--2140-border)] px-4 pb-16 pt-10 sm:pt-14">
        <div className="mx-auto max-w-[1100px]">
          <img
            src="/logo.jpg"
            alt="2140.wtf"
            className="mb-6 h-32 sm:h-40 md:h-52 lg:h-64 w-auto"
          />
          <p className="mb-8 max-w-[62ch] text-[clamp(1.125rem,2.5vw,1.5rem)] text-[var(--2140-muted)]">
            The home for Bitcoin art, events, and writing on Nostr. A feed-native client based on 2140.wtf, made for the bitcoin culture that outlives the cycles.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={`/${TWO140_NPUB}`}
              className="inline-flex items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--2140-bitcoin)] px-4 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-[var(--2140-bitcoin-hover)]"
            >
              Explore the feed <ArrowRight className="size-4" />
            </Link>
            <PwaInstallButton
              variant="pill"
              className="border-[var(--2140-border)] text-[var(--2140-fg)] hover:bg-[var(--2140-raised)]"
            />
          </div>
          <div className="mt-3">
            <ApkDownloadLink
              variant="inline"
              alwaysShow
              className="text-[var(--2140-muted)] hover:text-[var(--2140-fg)]"
            />
          </div>
        </div>
      </section>

      {/* Art — only shown when there are listings to display */}
      {!artLoading && artListings.length > 0 && (
        <section className="border-b border-[var(--2140-border)] px-4 py-16" id="art">
          <div className="mx-auto max-w-[1100px]">
            <div className="mb-6 flex items-end justify-between gap-4">
              <div>
                <p className="mb-2 font-[family-name:var(--font-mono)] text-[0.75rem] uppercase tracking-[0.08em] text-[var(--2140-muted)]">NIP-99 Listings</p>
                <h2 className="flex items-center gap-2 text-2xl font-bold">
                  <Palette className="size-5 text-[var(--2140-bitcoin)]" /> Art
                </h2>
              </div>
              <Link to="/art" className="whitespace-nowrap text-sm font-medium text-[var(--2140-nostr)] hover:text-[var(--2140-nostr-hover)]">
                Browse marketplace →
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {artListings.map((listing) => (
                <Link
                  key={listing.id}
                  to={`/${nip19.naddrEncode({ kind: listing.event.kind, pubkey: listing.pubkey, identifier: listing.dTag })}`}
                  className="group block rounded-[var(--radius-lg)] border border-[var(--2140-border)] bg-[var(--2140-surface)] p-5 transition-colors hover:border-[var(--2140-border-hover)] hover:bg-[var(--2140-raised)]"
                >
                  <ClassifiedListingContent event={listing.event} compact />
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Events */}
      <section className="border-b border-[var(--2140-border)] px-4 py-16" id="events">
        <div className="mx-auto max-w-[1100px]">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <p className="mb-2 font-[family-name:var(--font-mono)] text-[0.75rem] uppercase tracking-[0.08em] text-[var(--2140-muted)]">Calendar</p>
              <h2 className="flex items-center gap-2 text-2xl font-bold">
                <CalendarDays className="size-5 text-[var(--2140-bitcoin)]" /> Events
              </h2>
            </div>
            <Link to="/events" className="whitespace-nowrap text-sm font-medium text-[var(--2140-nostr)] hover:text-[var(--2140-nostr-hover)]">
              Full calendar →
            </Link>
          </div>

          {eventsLoading ? (
            <SectionSpinner />
          ) : calendarEvents.length === 0 ? (
            <LandingEmptyState message="Nothing is happening at the moment." />
          ) : (
            <div className="flex flex-col gap-4">
              {calendarEvents.map((event) => {
                const dTag = getTag(event, 'd') ?? '';
                return (
                  <Link
                    key={event.id}
                    to={`/${nip19.naddrEncode({ kind: event.kind, pubkey: event.pubkey, identifier: dTag })}`}
                    className="block transition-opacity hover:opacity-90"
                  >
                    <CalendarEventContent event={event} compact />
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Footer */}
      <footer className="px-4 py-12 text-sm text-[var(--2140-muted)]">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 font-[family-name:var(--font-display)] text-xl font-bold tracking-[-0.04em]">
            <img src="/logo.jpg" alt="2140.wtf" className="h-7 w-auto" />
          </div>
          <div className="flex gap-5">
            <a href="https://2140.wtf" target="_blank" rel="noreferrer" className="hover:text-[var(--2140-fg)]">2140.wtf</a>
            <Link to="/settings/network" className="hover:text-[var(--2140-fg)]">Relays</Link>
          </div>
        </div>
        <AndroidCertBlock />
      </footer>
    </div>
  );
}

/**
 * Published Android signing-certificate fingerprint — the authenticity anchor
 * for sideloaded APKs (same practice as Signal/F-Droid download pages).
 * Click to copy; compare against `apksigner verify --print-certs` output.
 */
function AndroidCertBlock() {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    writeClipboardText(ANDROID_CERT_SHA256);
    setCopied(true);
    toast({ title: 'Certificate fingerprint copied' });
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="mx-auto mt-8 max-w-[1100px] border-t border-[var(--2140-border)] pt-6">
      <p className="mb-2 font-[family-name:var(--font-mono)] text-[0.7rem] uppercase tracking-[0.08em]">
        Android app — signing certificate (SHA-256)
      </p>
      <button
        type="button"
        onClick={handleCopy}
        className="group block w-full break-all text-left font-[family-name:var(--font-mono)] text-xs text-[var(--2140-fg)]/80 transition-colors hover:text-[var(--2140-fg)]"
        title="Click to copy"
      >
        <span className="break-all">{ANDROID_CERT_SHA256}</span>
        {copied ? (
          <Check className="ml-1.5 inline-block size-3.5 text-green-500" />
        ) : (
          <Copy className="ml-1.5 inline-block size-3.5 opacity-40 transition-opacity group-hover:opacity-80" />
        )}
      </button>
      <p className="mt-2 text-xs leading-relaxed">
        Every 2140.wtf Android release is signed with this key. Verify a sideloaded APK with{' '}
        <code className="font-[family-name:var(--font-mono)]">apksigner verify --print-certs app.apk</code>{' '}
        — if the fingerprint doesn't match, the app didn't come from us.
      </p>
      <p className="mt-2 text-xs leading-relaxed">
        <a
          href={ANDROID_APK_DOWNLOAD_URL}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline underline-offset-2 hover:text-[var(--2140-fg)]"
        >
          Download app-release.apk
        </a>{' '}
        or browse{' '}
        <a
          href={ANDROID_APK_RELEASES_URL}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-[var(--2140-fg)]"
        >
          GitHub Releases
        </a>
        .
      </p>
    </div>
  );
}
