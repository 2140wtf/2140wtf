/**
 * Composer media placement helpers.
 *
 * Uploaded files are inserted into the note body as URLs. The compose preview
 * must render them where the URL actually sits in the body (a video URL above
 * the text must preview above the text), not always as a block below it.
 *
 * `NoteContent` already renders media URLs inline at their position. These
 * helpers decide which attachments are already represented in the body so the
 * composer only draws a standalone local preview for the ones that are not
 * (still uploading, failed, or the URL was removed from the text).
 */
import { EMBED_MEDIA_URL_REGEX, IMAGE_URL_REGEX, stripMediaUrlSuffix } from '@/lib/mediaUrls';

export type ComposerMediaKind = 'image' | 'video' | 'audio' | 'file';

export interface ComposerMediaLike {
  kind: ComposerMediaKind;
  /** Present once the Blossom upload has completed and the URL is in the body. */
  remoteUrl?: string;
}

/**
 * True when `NoteContent` will render this attachment's URL inline in the body.
 * The kind check matters: a completed `.mp4` attachment whose URL was turned
 * into a plain link (or removed) must still get a standalone preview.
 */
export function attachmentRendersInline(
  content: string,
  attachment: ComposerMediaLike,
): boolean {
  const url = attachment.remoteUrl;
  if (!url || !content.includes(url)) return false;

  if (attachment.kind === 'image') return IMAGE_URL_REGEX.test(stripMediaUrlSuffix(url));
  if (attachment.kind === 'video' || attachment.kind === 'audio') {
    return EMBED_MEDIA_URL_REGEX.test(stripMediaUrlSuffix(url));
  }
  return false;
}

/**
 * Attachments that still need a standalone preview below the body. Kept in
 * their original order.
 */
export function attachmentsOutsideBody<T extends ComposerMediaLike>(
  content: string,
  attachments: readonly T[],
): T[] {
  return attachments.filter((attachment) => !attachmentRendersInline(content, attachment));
}

/**
 * Remove every occurrence of an attachment URL from the body, including the
 * `#fragment` / `?query` variants that render as the same media. Removing by
 * whole-line equality used to leave the URL (and the published media) behind
 * when it shared a line with text or carried `#t=`.
 */
export function removeMediaUrlFromContent(content: string, url: string): string {
  if (!url) return content;

  // Plain string search — no dynamic RegExp. Drop the URL and any immediately
  // following `#fragment` / `?query` that belongs to the same media token.
  let without = '';
  let rest = content;
  let index = rest.indexOf(url);
  while (index !== -1) {
    without += rest.slice(0, index);
    let after = rest.slice(index + url.length);
    const suffix = /^[?#]\S*/.exec(after);
    if (suffix) after = after.slice(suffix[0].length);
    rest = after;
    index = rest.indexOf(url);
  }
  without += rest;

  return without
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .split('\n')
    .filter((line, i, arr) => line.trim() !== '' || (i > 0 && i < arr.length - 1))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
