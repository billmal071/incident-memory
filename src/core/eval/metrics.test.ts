import { describe, expect, it } from 'vitest';
import { hitAtK, mean, recallAtK } from './metrics.ts';

describe('recallAtK', () => {
  it('is the share of gold ids found in the top k', () => {
    expect(recallAtK(['A', 'X', 'B', 'C'], ['A', 'B', 'C'], 3)).toBeCloseTo(2 / 3);
  });

  it('is 1 when all gold ids are in the top k', () => {
    expect(recallAtK(['B', 'A'], ['A', 'B'], 3)).toBe(1);
  });
});

describe('hitAtK', () => {
  it('is 1 when the gold id is in the top k and 0 otherwise', () => {
    expect(hitAtK(['A', 'B'], 'B', 2)).toBe(1);
    expect(hitAtK(['A', 'B'], 'B', 1)).toBe(0);
  });
});

describe('mean', () => {
  it('averages values and returns null for an empty list', () => {
    expect(mean([1, 0, 1, 1])).toBe(0.75);
    expect(mean([])).toBeNull();
  });
});
