import { describe, expect, it } from 'vitest';
import { keywordAny, keywordOverlap } from './baseline.ts';

const docs = [
  { id: 'OLD-BOTH', text: 'checkout errors after deploy', order: 1 },
  { id: 'NEW-ONE', text: 'payments errors', order: 3 },
  { id: 'MID-NONE', text: 'disk full', order: 2 },
];

describe('keywordAny', () => {
  it('returns docs containing any query term, newest first, with no relevance ranking', () => {
    expect(keywordAny('Checkout errors', docs)).toEqual(['NEW-ONE', 'OLD-BOTH']);
  });

  it('does not apply synonyms', () => {
    expect(keywordAny('release', docs)).toEqual([]);
  });
});

describe('keywordOverlap', () => {
  it('orders matches by the number of distinct query terms they contain, then newest first', () => {
    expect(keywordOverlap('Checkout errors', docs)).toEqual(['OLD-BOTH', 'NEW-ONE']);
  });
});
