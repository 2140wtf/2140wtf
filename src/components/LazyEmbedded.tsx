import { lazy, Suspense, type ComponentProps } from 'react';

import { sanitizeUrl } from '@/lib/sanitizeUrl';

/**
 * Lazy wrappers for the large embedded-event cards.
 *
 * Many feed-adjacent components (composer quote preview, reply/comment hover
 * contexts, highlights) import these statically; routing them through this
 * module keeps the markdown/embed bundle out of the initial feed payload until
 * an embed is actually rendered.
 */
const EmbeddedNoteInner = lazy(() =>
  import('@/components/EmbeddedNote').then((m) => ({ default: m.EmbeddedNote })),
);
const EmbeddedNaddrInner = lazy(() =>
  import('@/components/EmbeddedNaddr').then((m) => ({ default: m.EmbeddedNaddr })),
);
const LinkEmbedInner = lazy(() =>
  import('@/components/LinkEmbed').then((m) => ({ default: m.LinkEmbed })),
);
const BitcoinTxPreviewInner = lazy(() =>
  import('@/components/BitcoinContentHeader').then((m) => ({ default: m.BitcoinTxPreview })),
);
const BitcoinAddressPreviewInner = lazy(() =>
  import('@/components/BitcoinContentHeader').then((m) => ({ default: m.BitcoinAddressPreview })),
);

const FALLBACK = <div className="my-2 h-24 rounded-xl border border-border bg-muted/40" />;

export function LinkEmbed(props: ComponentProps<typeof LinkEmbedInner>) {
  const href = sanitizeUrl(props.url);
  return (
    <Suspense
      fallback={href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline break-all"
        >
          {props.url}
        </a>
      ) : null}
    >
      <LinkEmbedInner {...props} />
    </Suspense>
  );
}

export function EmbeddedNote(props: ComponentProps<typeof EmbeddedNoteInner>) {
  return (
    <Suspense fallback={FALLBACK}>
      <EmbeddedNoteInner {...props} />
    </Suspense>
  );
}

export function EmbeddedNaddr(props: ComponentProps<typeof EmbeddedNaddrInner>) {
  return (
    <Suspense fallback={FALLBACK}>
      <EmbeddedNaddrInner {...props} />
    </Suspense>
  );
}

export function BitcoinTxPreview(props: ComponentProps<typeof BitcoinTxPreviewInner>) {
  return (
    <Suspense fallback={FALLBACK}>
      <BitcoinTxPreviewInner {...props} />
    </Suspense>
  );
}

export function BitcoinAddressPreview(props: ComponentProps<typeof BitcoinAddressPreviewInner>) {
  return (
    <Suspense fallback={FALLBACK}>
      <BitcoinAddressPreviewInner {...props} />
    </Suspense>
  );
}
