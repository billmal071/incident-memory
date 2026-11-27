import { describe, expect, it } from 'vitest';
import { findRunbooks } from './runbooks.ts';
import type { RunbookRecord } from './types.ts';

function runbook(pageId: string, overrides: Partial<RunbookRecord> = {}): RunbookRecord {
  return { pageId, title: 'Untitled', labels: ['runbook'], body: 'General steps for responders.', ...overrides };
}

const query = { summary: 'Need to roll back the bad release', description: 'Errors spiked after deploy' };

describe('findRunbooks', () => {
  it('ranks a title or label match above a single mention in the body', () => {
    const results = findRunbooks(query, [
      runbook('RB-BODY', { title: 'Queue backlog', body: 'Drain consumers. If a deploy caused it, ask the owner.' }),
      runbook('RB-TITLE', { title: 'Bad deploy rollback', labels: ['runbook', 'deploy'] }),
    ]);
    expect(results.map((r) => r.pageId)).toEqual(['RB-TITLE', 'RB-BODY']);
  });

  it('boosts a runbook that similar past incidents used, and says which ones', () => {
    const results = findRunbooks(
      query,
      [runbook('RB-A', { title: 'Deploy checklist' }), runbook('RB-B', { title: 'Deploy checklist' })],
      { linkedFrom: [{ key: 'INC-7', runbookIds: ['RB-B'] }] },
    );
    expect(results[0]!.pageId).toBe('RB-B');
    expect(results[0]!.why).toBe('matched: deploy; used by similar incidents INC-7');
  });

  it('includes a linked runbook even without shared terms, and drops unlinked non-matches', () => {
    const results = findRunbooks(query, [runbook('RB-LINKED', { title: 'Cache stampede' }), runbook('RB-NONE', { title: 'Disk full' })], {
      linkedFrom: [{ key: 'INC-1', runbookIds: ['RB-LINKED'] }],
    });
    expect(results.map((r) => r.pageId)).toEqual(['RB-LINKED']);
  });

  it('respects the limit', () => {
    const many = ['1', '2', '3'].map((n) => runbook(`RB-${n}`, { title: `Deploy rollback ${n}` }));
    expect(findRunbooks(query, many, { limit: 2 })).toHaveLength(2);
  });
});
