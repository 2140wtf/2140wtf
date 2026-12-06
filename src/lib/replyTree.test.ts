import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@nostrify/nostrify';

import { buildReplyTree, MAX_REPLY_TREE_DEPTH, pruneReplyTreeByTrust, type ReplyNode } from './replyTree';

function ev(id: string, pubkey = 'a'.repeat(64), createdAt = 1): NostrEvent {
  return {
    id,
    pubkey,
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

const TRUSTED = 'a'.repeat(64);
const SPAM = 'b'.repeat(64);
const trustOnly = (pk: string) => (pk === TRUSTED ? true : false);

function replyNode(id: string, author: string, children: ReplyNode[] = []): ReplyNode {
  return { event: ev(id, author), children };
}

describe('pruneReplyTreeByTrust', () => {
  it('removes an untrusted reply under a trusted one', () => {
    const spam = replyNode('s', SPAM);
    const root = replyNode('r', TRUSTED, [spam]);

    const result = pruneReplyTreeByTrust([root], trustOnly);

    expect(result.visible).toHaveLength(1);
    expect(result.visible[0].children).toEqual([]);
    expect(result.hidden.map((n) => n.event.id)).toEqual(['s']);
    expect(result.hiddenCount).toBe(1);
  });

  it('removes an untrusted branch and all replies under it', () => {
    const spam = replyNode('s', SPAM, [replyNode('s2', SPAM)]);

    const result = pruneReplyTreeByTrust([spam], trustOnly);

    expect(result.visible).toEqual([]);
    expect(result.hidden).toEqual([spam]);
    expect(result.hiddenCount).toBe(2);
  });

  it('keeps an untrusted parent when a trusted reply is below it', () => {
    const parent = replyNode('p', SPAM, [replyNode('t', TRUSTED)]);

    const result = pruneReplyTreeByTrust([parent], trustOnly);

    expect(result.visible).toHaveLength(1);
    expect(result.visible[0].children[0].event.id).toBe('t');
    expect(result.hidden).toEqual([]);
    expect(result.hiddenCount).toBe(0);
  });

  it('prunes untrusted siblings under a trusted root', () => {
    const root = replyNode('r', TRUSTED, [
      replyNode('t', TRUSTED),
      replyNode('s', SPAM),
    ]);

    const result = pruneReplyTreeByTrust([root], trustOnly);

    expect(result.visible[0].children.map((n) => n.event.id)).toEqual(['t']);
    expect(result.hidden.map((n) => n.event.id)).toEqual(['s']);
  });

  it('fails open when verdicts are unavailable', () => {
    const root = replyNode('r', SPAM, [replyNode('s', SPAM)]);

    const result = pruneReplyTreeByTrust([root], () => undefined);

    expect(result.visible).toHaveLength(1);
    expect(result.visible[0].children).toHaveLength(1);
    expect(result.hidden).toEqual([]);
  });
});
