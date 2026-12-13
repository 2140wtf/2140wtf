import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { TestApp } from '@/test/TestApp';
import { NoteContent } from './NoteContent';
import type { NostrEvent } from '@nostrify/nostrify';

// VideoPlayer needs AudioPlayerProvider; the ordering contract under test is
// NoteContent's, so render a lightweight stand-in at the media token position.
vi.mock('./VideoPlayer', () => ({
  VideoPlayer: ({ src }: { src: string }) => (
    <div data-testid="video-player" data-src={src} />
  ),
}));

describe('NoteContent', () => {
  it('linkifies URLs in kind 1 events', async () => {
    const event: NostrEvent = {
      id: 'test-id',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      content: 'Check out this link: https://example.com for more info',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    // Inline URLs render as compact LinkPreview cards (<a> named by its domain)
    const link = await screen.findByRole('link', { name: /example\.com/ });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href');
    expect(link.getAttribute('href')?.includes('example.com')).toBe(true);
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('linkifies URLs in kind 1111 events (comments)', async () => {
    const event: NostrEvent = {
      id: 'test-comment-id',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1111,
      tags: [
        ['a', '30040:pubkey:identifier'],
        ['k', '30040'],
        ['p', 'pubkey'],
      ],
      content: 'I think the log events should be different kind numbers instead of having a `log-type` tag. That way you can use normal Nostr filters to filter the log types. Also, the `note` type should just be a kind 1111: https://nostrbook.dev/kinds/1111 as specified in the spec.',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    // Inline URLs render as compact LinkPreview cards (<a> named by its domain)
    const link = await screen.findByRole('link', { name: /nostrbook\.dev/ });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href');
    expect(link.getAttribute('href')?.includes('nostrbook.dev')).toBe(true);
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('handles text without URLs correctly', async () => {
    const event: NostrEvent = {
      id: 'test-id',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1111,
      tags: [],
      content: 'This is just plain text without any links.',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    expect(await screen.findByText('This is just plain text without any links.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('renders hashtags as links', async () => {
    const event: NostrEvent = {
      id: 'test-id',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      content: 'This is a post about #nostr and #bitcoin development.',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    const nostrHashtag = await screen.findByRole('link', { name: '#nostr' });
    const bitcoinHashtag = screen.getByRole('link', { name: '#bitcoin' });
    
    expect(nostrHashtag).toBeInTheDocument();
    expect(bitcoinHashtag).toBeInTheDocument();
    expect(nostrHashtag).toHaveAttribute('href', '/t/nostr');
    expect(bitcoinHashtag).toHaveAttribute('href', '/t/bitcoin');
  });

  it('renders hashtags containing internal hyphens as a single link', async () => {
    const event: NostrEvent = {
      id: 'test-id',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      // `#70-706` is a full hashtag; `#nostr-` has a trailing hyphen that should be excluded.
      content: 'Reporte #70-706 from #nostr- community.',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    const codeHashtag = await screen.findByRole('link', { name: '#70-706' });
    expect(codeHashtag).toHaveAttribute('href', '/t/70-706');

    // Trailing hyphen must not be captured into the hashtag.
    const nostrHashtag = screen.getByRole('link', { name: '#nostr' });
    expect(nostrHashtag).toHaveAttribute('href', '/t/nostr');
  });

  it('falls back to the keyed name for users without metadata and styles them differently', async () => {
    // Use a valid npub for testing
    const event: NostrEvent = {
      id: 'test-id',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      content: `Mentioning nostr:npub1zg69v7ys40x77y352eufp27daufrg4ncjz4ummcjx3t83y9tehhsqepuh0`,
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    // The mention should be rendered with the keyed (npub-derived) fallback name
    const mention = await screen.findByRole('link');
    expect(mention).toBeInTheDocument();
    
    // Should have muted styling for fallback names (muted-foreground instead of primary)
    expect(mention).toHaveClass('text-muted-foreground');
    expect(mention).not.toHaveClass('text-primary');
    
    // The text should start with @ and use the keyed fallback (not a truncated npub)
    const linkText = mention.textContent;
    expect(linkText).not.toMatch(/^@npub1/); // Should not be a truncated npub
    expect(linkText).toEqual("@Anon-epuh0");
  });

  it('renders a media URL in its source position, before following text', async () => {
    const videoUrl =
      'https://blossom.primal.net/a2116176b4c76ee170df019aeeacd706ec736eb833641fe980d63e9b7403689f.mp4';
    const event: NostrEvent = {
      id: 'test-media-order',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      content: `${videoUrl}\n\nMory Kante - Yeke Yeke`,
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    const text = await screen.findByText(/Mory Kante/);
    const video = screen.getByTestId('video-player');
    expect(video).toHaveAttribute('data-src', videoUrl);
    // A media URL above the text must render above it, not be moved to the end.
    expect(
      video.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps word spacing when media embeds are suppressed', async () => {
    const event: NostrEvent = {
      id: 'test-suppressed-media',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [],
      content: 'my cat https://cdn.example/cat.png is cute',
      sig: 'test-sig',
    };

    const { container } = render(
      <TestApp>
        <NoteContent event={event} disableMediaEmbeds />
      </TestApp>
    );

    await waitFor(() =>
      expect(container.textContent?.replace(/\s+/g, ' ').trim()).toBe('my cat is cute'),
    );
  });

  it('renders one player when the body URL carries a fragment and imeta does not', async () => {
    const event: NostrEvent = {
      id: 'test-media-fragment',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [['imeta', 'url https://cdn.example/a.mp4', 'm video/mp4']],
      content: 'https://cdn.example/a.mp4#t=10\n\nwatch this',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    await waitFor(() => expect(screen.getAllByTestId('video-player')).toHaveLength(1));
  });

  it('does not duplicate an extension-less imeta URL already present as a link', async () => {
    const event: NostrEvent = {
      id: 'test-media-extensionless',
      pubkey: 'test-pubkey',
      created_at: Math.floor(Date.now() / 1000),
      kind: 1,
      tags: [['imeta', 'url https://cdn.example/abc123', 'm video/mp4']],
      content: 'hi https://cdn.example/abc123',
      sig: 'test-sig',
    };

    render(
      <TestApp>
        <NoteContent event={event} />
      </TestApp>
    );

    await waitFor(() => expect(screen.queryAllByTestId('video-player')).toHaveLength(0));
  });
});