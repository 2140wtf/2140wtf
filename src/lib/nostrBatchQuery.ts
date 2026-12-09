import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

/**
 * Relays cap how many authors one filter may name (often 1,000, sometimes
 * less). A follow list larger than that used to be sent as one filter, get
 * rejected, and leave the Follows tab empty. Stay well inside the cap.
 */
export const AUTHOR_BATCH_SIZE = 200;

type Queryable = {
  query: (
    filters: NostrFilter[],
    opts?: { signal?: AbortSignal },
  ) => Promise<NostrEvent[]>;
};

export interface AuthorBatchOptions {
  /** Called when some (not all) batches failed, so callers can mark the read partial. */
  onPartial?: (failedChunks: number, totalChunks: number) => void;
}

/** Deduplicate and split authors into relay-safe batches. */
export function chunkAuthors(
  authors: readonly string[],
  size: number = AUTHOR_BATCH_SIZE,
): string[][] {
  const unique = [...new Set(authors)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}

/**
 * Query the same filter across batched author lists, merging by event id.
 *
 * One rejected batch does not discard the others; only when every batch fails
 * does this throw, preserving react-query's error path.
 */
export async function queryByAuthors(
  nostr: Queryable,
  filter: NostrFilter,
  authors: readonly string[],
  signal?: AbortSignal,
  options: AuthorBatchOptions = {},
): Promise<NostrEvent[]> {
  const chunks = chunkAuthors(authors);
  if (chunks.length === 0) return [];
  if (chunks.length === 1) {
    return nostr.query([{ ...filter, authors: chunks[0] }], { signal });
  }

  const results = await Promise.allSettled(
    chunks.map((chunk) => nostr.query([{ ...filter, authors: chunk }], { signal })),
  );

  const byId = new Map<string, NostrEvent>();
  let failed = 0;
  for (const result of results) {
    if (result.status === 'fulfilled') {
      for (const event of result.value) byId.set(event.id, event);
    } else {
      failed += 1;
    }
  }

  if (failed === chunks.length) {
    throw new Error('All author-batched relay queries failed');
  }
  if (failed > 0) {
    // Partial data is still useful, but the caller must not present it as a
    // complete page (silently missing 200+ authors' posts).
    options.onPartial?.(failed, chunks.length);
  }
  return [...byId.values()];
}
