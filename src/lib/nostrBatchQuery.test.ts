import { describe, expect, it, vi } from 'vitest';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

import { AUTHOR_BATCH_SIZE, chunkAuthors, queryByAuthors } from './nostrBatchQuery';

function ev(id: string): NostrEvent {
  return {
    id: id.padEnd(64, '0'),
    pubkey: 'a'.repeat(64),
    kind: 1,
    created_at: 1,
    content: '',
    sig: '',
    tags: [],
  };
}

describe('chunkAuthors', () => {
  it('deduplicates and splits at the batch size', () => {
    const authors = Array.from({ length: AUTHOR_BATCH_SIZE * 2 + 1 }, (_, i) => `pk${i}`);
    const chunks = chunkAuthors([...authors, authors[0]]);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(AUTHOR_BATCH_SIZE);
    expect(chunks[1]).toHaveLength(AUTHOR_BATCH_SIZE);
    expect(chunks[2]).toEqual([authors[authors.length - 1]]);
  });

  it('returns nothing for an empty list', () => {
    expect(chunkAuthors([])).toEqual([]);
  });
});

describe('queryByAuthors', () => {
  it('sends one filter when the list fits a batch', async () => {
    const query = vi.fn(async () => [ev('a')]);
    const events = await queryByAuthors({ query }, { kinds: [1], limit: 10 }, ['pk1', 'pk2']);
    expect(query).toHaveBeenCalledTimes(1);
    expect(events.map((e) => e.id)).toEqual([ev('a').id]);
  });

  it('batches larger lists and merges/dedupes results', async () => {
    const query = vi.fn(async (filters: NostrFilter[]) => {
      const authors = filters[0].authors ?? [];
      return [ev(authors[0]), ev('shared')];
    });
    const authors = Array.from({ length: AUTHOR_BATCH_SIZE + 5 }, (_, i) => `pk${i}`);

    const events = await queryByAuthors({ query }, { kinds: [1], limit: 10 }, authors);

    expect(query).toHaveBeenCalledTimes(2);
    // `shared` appears in both batches but is returned once.
    expect(events.filter((e) => e.id === ev('shared').id)).toHaveLength(1);
    expect(events).toHaveLength(3);
  });

  it('keeps fulfilled batches when one fails', async () => {
    let call = 0;
    const query = vi.fn(async () => {
      call += 1;
      if (call === 1) throw new Error('relay down');
      return [ev('ok')];
    });
    const authors = Array.from({ length: AUTHOR_BATCH_SIZE + 2 }, (_, i) => `pk${i}`);

    await expect(
      queryByAuthors({ query }, { kinds: [1], limit: 10 }, authors),
    ).resolves.toHaveLength(1);
  });

  it('reports a partial read when only some batches fail', async () => {
    let call = 0;
    const onPartial = vi.fn();
    const query = vi.fn(async () => {
      call += 1;
      if (call === 1) throw new Error('relay down');
      return [ev('ok')];
    });
    const authors = Array.from({ length: AUTHOR_BATCH_SIZE + 2 }, (_, i) => `pk${i}`);

    await queryByAuthors({ query }, { kinds: [1], limit: 10 }, authors, undefined, {
      onPartial,
    });

    expect(onPartial).toHaveBeenCalledWith(1, 2);
  });

  it('throws only when every batch fails', async () => {
    const query = vi.fn(async () => {
      throw new Error('offline');
    });
    const authors = Array.from({ length: AUTHOR_BATCH_SIZE + 2 }, (_, i) => `pk${i}`);

    await expect(
      queryByAuthors({ query }, { kinds: [1], limit: 10 }, authors),
    ).rejects.toThrow('All author-batched relay queries failed');
  });
});
