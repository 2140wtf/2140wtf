import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

import { buildReplyTree, MAX_REPLY_TREE_DEPTH, type ReplyNode } from './replyTree';

function ev(id: string, createdAt = 1): NostrEvent {
  return {
    id,
    pubkey: 'a'.repeat(64),
    kind: 1,
    created_at: createdAt,
    content: '',
    sig: '',
    tags: [],
  };
}

function fromMap(map: Map<string, NostrEvent[]>) {
  return (id: string) => map.get(id) ?? [];
}

describe('buildReplyTree', () => {
  it('builds a simple tree and hides extra siblings', () => {
    const a = ev('a');
    const b = ev('b');
    const c = ev('c');
    const tree = buildReplyTree([a], fromMap(new Map([['a', [b, c]]])));

    expect(tree).toHaveLength(1);
    expect(tree[0].children.map((n) => n.event.id)).toEqual(['b']);
    expect(tree[0].hiddenChildren?.map((n) => n.event.id)).toEqual(['c']);
  });

  it('breaks a two-node cycle instead of recursing forever', () => {
    const a = ev('a');
    const b = ev('b');
    const tree = buildReplyTree([a], fromMap(new Map([['a', [b]], ['b', [a]]])));

    expect(tree[0].event.id).toBe('a');
    expect(tree[0].children[0].event.id).toBe('b');
    // The repeated `a` is cut to a leaf (it still renders once).
    expect(tree[0].children[0].children[0].event.id).toBe('a');
    expect(tree[0].children[0].children[0].children).toEqual([]);
  });

  it('breaks a self-cycle by keeping the repeated node as a leaf', () => {
    const a = ev('a');
    const tree = buildReplyTree([a], fromMap(new Map([['a', [a]]])));

    expect(tree).toHaveLength(1);
    // `a` renders once more as a leaf; it does not recurse.
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].children).toEqual([]);
  });

  it('caps a very deep chain', () => {
    const nodes = Array.from({ length: MAX_REPLY_TREE_DEPTH * 2 }, (_, i) => ev(`n${i}`));
    const map = new Map<string, NostrEvent[]>();
    for (let i = 0; i < nodes.length - 1; i++) map.set(nodes[i].id, [nodes[i + 1]]);

    let node: ReplyNode | undefined = buildReplyTree([nodes[0]], fromMap(map))[0];
    let depth = 0;
    while (node?.children.length) {
      node = node.children[0];
      depth += 1;
    }
    expect(depth).toBe(MAX_REPLY_TREE_DEPTH);
  });
});
