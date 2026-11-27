import { describe, expect, it } from 'vitest';
import { SEED_RUNBOOKS, seedChanges, seedIncidents } from '../seed/index.ts';
import { minutesAgo } from '../seed/time.ts';
import { tokenize } from '../text.ts';
import { EVAL_CASES, TUNING_CASES, VALIDATION_CASES, type EvalCase } from './cases.ts';
import { EVAL_NOW } from './evaluate.ts';
import { TEST_CASES } from './test-cases.ts';

const ALL_SETS = { tuning: TUNING_CASES, validation: VALIDATION_CASES, test: TEST_CASES };

describe('eval case sets', () => {
  it('splits the original 20 cases into the first 10 by id for tuning and the rest for validation', () => {
    const ids = EVAL_CASES.map((c) => c.id).sort();
    expect(TUNING_CASES.map((c) => c.id)).toEqual(ids.slice(0, 10));
    expect(VALIDATION_CASES.map((c) => c.id)).toEqual(ids.slice(10));
  });

  it('has 20 held-out test cases and no id shared between sets', () => {
    expect(TEST_CASES).toHaveLength(20);
    const all = Object.values(ALL_SETS).flat().map((c) => c.id);
    expect(new Set(all).size).toBe(all.length);
  });

  for (const [name, cases] of Object.entries(ALL_SETS)) {
    describe(`${name} set`, () => {
      it.each(cases.map((c) => [c.id, c] as const))('%s has gold labels that exist and are reachable at its start time', (_id, c) => {
        expectReachableGold(c);
      });
    });
  }

  it.each(TEST_CASES.map((c) => [c.id, c] as const))('%s does not copy four or more consecutive words from any seed incident', (_id, c) => {
    const caseGrams = ngrams(`${c.summary} ${c.description}`, 4);
    for (const incident of seedIncidents(EVAL_NOW)) {
      const seedGrams = ngrams(`${incident.summary} ${incident.description} ${incident.comments.map((x) => x.body).join(' ')}`, 4);
      expect([...caseGrams].filter((g) => seedGrams.has(g)), incident.issueKey).toEqual([]);
    }
  });
});

function expectReachableGold(c: EvalCase): void {
  const start = Date.parse(minutesAgo(EVAL_NOW, c.startedMinutesAgo));
  const resolved = new Map(seedIncidents(EVAL_NOW).map((i) => [i.issueKey, Date.parse(i.resolvedAt!)]));
  for (const key of c.goldSimilar) {
    expect(resolved.has(key), key).toBe(true);
    expect(resolved.get(key)!, key).toBeLessThanOrEqual(start);
  }
  if (c.goldRunbook) expect(SEED_RUNBOOKS.map((r) => r.pageId)).toContain(c.goldRunbook);
  if (c.goldChange) {
    const change = seedChanges(EVAL_NOW).find((ch) => ch.id === c.goldChange);
    expect(change?.service).toBe(c.service);
    const minutesBefore = (start - Date.parse(change!.at)) / 60_000;
    expect(minutesBefore).toBeGreaterThanOrEqual(0);
    expect(minutesBefore).toBeLessThanOrEqual(240);
  }
}

function ngrams(text: string, n: number): Set<string> {
  const words = tokenize(text);
  return new Set(words.slice(0, Math.max(0, words.length - n + 1)).map((_, i) => words.slice(i, i + n).join(' ')));
}
