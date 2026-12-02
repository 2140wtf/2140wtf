import { describe, expect, it } from 'vitest';

import {
  attachmentRendersInline,
  attachmentsOutsideBody,
  type ComposerMediaLike,
} from './composerMedia';

const VIDEO = 'https://blossom.primal.net/a2116176b4c76ee170df019aeeacd706ec736eb833641fe980d63e9b7403689f.mp4';
const IMAGE = 'https://blossom.primal.net/photo.png';

function att(partial: Partial<ComposerMediaLike>): ComposerMediaLike {
  return { kind: 'video', ...partial };
}

describe('composer media placement', () => {
  it('treats a ready video URL in the body as inline, wherever it sits', () => {
    const content = `${VIDEO}\n\nMory Kante - Yeke Yeke`;
    expect(attachmentRendersInline(content, att({ remoteUrl: VIDEO }))).toBe(true);
    expect(attachmentsOutsideBody(content, [att({ remoteUrl: VIDEO })])).toEqual([]);
  });

  it('keeps an upload without a remote URL outside the body', () => {
    expect(attachmentRendersInline('text', att({}))).toBe(false);
    expect(attachmentsOutsideBody('text', [att({})])).toHaveLength(1);
  });

  it('keeps a ready upload whose URL was removed from the body', () => {
    expect(attachmentRendersInline('just text', att({ remoteUrl: VIDEO }))).toBe(false);
  });

  it('does not hide a video URL that NoteContent would not render as media', () => {
    expect(attachmentRendersInline('https://example.com/watch', att({ remoteUrl: 'https://example.com/watch' }))).toBe(false);
  });

  it('treats a ready image URL in the body as inline', () => {
    expect(attachmentRendersInline(`pic ${IMAGE}`, att({ kind: 'image', remoteUrl: IMAGE }))).toBe(true);
  });

  it('never treats files as inline', () => {
    const file = 'https://blossom.primal.net/doc.pdf';
    expect(attachmentRendersInline(`see ${file}`, att({ kind: 'file', remoteUrl: file }))).toBe(false);
  });
});
