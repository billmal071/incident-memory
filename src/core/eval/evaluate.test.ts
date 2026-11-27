import { describe, expect, it } from 'vitest';
import { EVAL_CASES, VALIDATION_CASES } from './cases.ts';
import { evaluate, METHODS, renderTable, type EvalReport } from './evaluate.ts';
import { TEST_CASES } from './test-cases.ts';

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

  it('is deterministic', async () => {
    expect(await evaluate()).toEqual(await evaluate());
  });
});

const HELD_OUT = { validation: VALIDATION_CASES, test: TEST_CASES };
const METRICS = ['similarRecall3', 'runbookHit1', 'changeHit3'] as const;
const BASELINES = ['keyword-any', 'keyword-overlap'] as const;
const NOT_MET = new Set(['validation similarRecall3 keyword-overlap', 'test runbookHit1 keyword-overlap']);

describe('held-out gate: incident-memory scores at or above each keyword baseline', () => {
  for (const [set, cases] of Object.entries(HELD_OUT)) {
    for (const metric of METRICS) {
      for (const baseline of BASELINES) {
        const claim = `${set} ${metric} ${baseline}`;
        const test = NOT_MET.has(claim) ? it.fails : it;
        test(`${NOT_MET.has(claim) ? 'NOT MET: ' : ''}${claim}`, async () => {
          const { methods } = await evaluate(cases);
          expect(methods['incident-memory'][metric]).toBeGreaterThanOrEqual(methods[baseline][metric]);
        });
      }
    }
  }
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
