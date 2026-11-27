import { describe, expect, it } from 'vitest';
import { bm25 } from './bm25.ts';

describe('bm25', () => {
  it('scores a document with a rare matching term above one with a common matching term', () => {
    const docs = [
      ['checkout', 'error', 'cert'],
      ['checkout', 'error'],
      ['checkout', 'latency'],
    ];
    const scores = bm25(['cert', 'checkout'], docs);
    expect(scores[0]!.score).toBeGreaterThan(scores[1]!.score);
  });

  it('gives zero and no matched terms to a document without query terms', () => {
    const [hit, miss] = bm25(['cert'], [['cert'], ['queue']]);
    expect(hit!.matched).toEqual(['cert']);
    expect(miss).toEqual({ score: 0, matched: [] });
  });

  it('counts repeated query terms once', () => {
    const docs = [['cert'], ['queue']];
    expect(bm25(['cert', 'cert'], docs)[0]!.score).toBe(bm25(['cert'], docs)[0]!.score);
  });

  it('handles an empty corpus', () => {
    expect(bm25(['cert'], [])).toEqual([]);
  });
});
