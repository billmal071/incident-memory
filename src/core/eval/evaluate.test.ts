import { describe, expect, it } from 'vitest';
import { EVAL_CASES } from './cases.ts';
import { evaluate, METHODS, renderTable, type EvalReport } from './evaluate.ts';

describe('evaluate on the golden cases', () => {
  it('runs all 20 cases and counts the cases that have each kind of gold label', async () => {
    const report = await evaluate();
    expect(report.cases).toBe(20);
    expect(report.counts).toEqual({
      similar: EVAL_CASES.length,
      runbook: EVAL_CASES.filter((c) => c.goldRunbook).length,
      change: EVAL_CASES.filter((c) => c.goldChange).length,
    });
  });

  it('scores our retrieval at or above both keyword baselines on every metric', async () => {
    const { methods } = await evaluate();
    for (const baseline of ['keyword-any', 'keyword-overlap'] as const) {
      expect(methods['incident-memory'].similarRecall3).toBeGreaterThanOrEqual(methods[baseline].similarRecall3);
      expect(methods['incident-memory'].runbookHit1).toBeGreaterThanOrEqual(methods[baseline].runbookHit1);
      expect(methods['incident-memory'].changeHit3).toBeGreaterThanOrEqual(methods[baseline].changeHit3);
    }
  });

  it('is deterministic', async () => {
    expect(await evaluate()).toEqual(await evaluate());
  });
});

describe('renderTable', () => {
  it('prints one markdown row per method with the case counts in the header', () => {
    const scores = { similarRecall3: 0.5, runbookHit1: 0.25, changeHit3: 1 };
    const report: EvalReport = {
      cases: 20,
      counts: { similar: 20, runbook: 19, change: 8 },
      methods: Object.fromEntries(METHODS.map((m) => [m, scores])) as EvalReport['methods'],
      perCase: [],
    };
    expect(renderTable(report).split('\n')).toEqual([
      '| Method | Similar recall@3 (n=20) | Runbook hit@1 (n=19) | Suspect change hit@3 (n=8) |',
      '|---|---|---|---|',
      '| incident-memory | 0.50 | 0.25 | 1.00 |',
      '| keyword-any | 0.50 | 0.25 | 1.00 |',
      '| keyword-overlap | 0.50 | 0.25 | 1.00 |',
    ]);
  });
});
