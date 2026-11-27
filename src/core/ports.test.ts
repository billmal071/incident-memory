import { describe, expect, it } from 'vitest';
import { FakeChanges, FakeConfluence, FakeJira, FakeLlm, FakeStore } from './ports.ts';
import type { ChangeRecord, IncidentRecord, RunbookRecord } from './types.ts';

const incident = (key: string, resolvedAt: string | null): IncidentRecord => ({
  issueKey: key,
  summary: `summary ${key}`,
  description: '',
  service: 'checkout-api',
  createdAt: '2026-01-01T00:00:00.000Z',
  resolvedAt,
  comments: [{ id: 'c1', author: 'a', createdAt: '2026-01-01T00:00:00.000Z', body: 'root cause' }],
  runbookIds: [],
  changeIds: [],
});

const change = (id: string, service: string, at: string): ChangeRecord => ({
  id,
  type: 'deploy',
  service,
  ref: id,
  title: id,
  author: 'a',
  at,
});

describe('FakeJira', () => {
  const jira = new FakeJira([incident('INC-1', '2026-01-02T00:00:00.000Z'), incident('INC-2', null)]);

  it('returns only resolved incidents when asked', async () => {
    const found = await jira.searchIncidents({ resolvedOnly: true });
    expect(found.map((i) => i.issueKey)).toEqual(['INC-1']);
  });

  it('caps results at maxResults', async () => {
    expect(await jira.searchIncidents({ maxResults: 1 })).toHaveLength(1);
  });

  it('gets an incident and its comments by key', async () => {
    expect((await jira.getIncident('INC-2'))?.issueKey).toBe('INC-2');
    expect(await jira.getIncident('NOPE')).toBeNull();
    expect((await jira.getComments('INC-1')).map((c) => c.body)).toEqual(['root cause']);
    expect(await jira.getComments('NOPE')).toEqual([]);
  });
});

describe('FakeConfluence', () => {
  const runbook: RunbookRecord = { pageId: 'RB-1', title: 'Rollback', labels: ['runbook'], body: 'b' };
  const other: RunbookRecord = { pageId: 'P-2', title: 'Notes', labels: ['meeting'], body: 'b' };
  const confluence = new FakeConfluence([runbook, other]);

  it('filters runbooks by label', async () => {
    expect((await confluence.searchRunbooks({ label: 'runbook' })).map((r) => r.pageId)).toEqual(['RB-1']);
  });

  it('gets a page by id', async () => {
    expect(await confluence.getRunbook('P-2')).toEqual(other);
    expect(await confluence.getRunbook('nope')).toBeNull();
  });
});

describe('FakeChanges', () => {
  const changes = new FakeChanges([
    change('C1', 'checkout-api', '2026-01-01T10:00:00.000Z'),
    change('C2', 'checkout-api', '2026-01-01T12:00:00.000Z'),
    change('C3', 'payments', '2026-01-01T11:00:00.000Z'),
  ]);

  it('returns changes for the service inside the time range, inclusive', async () => {
    const found = await changes.query({
      service: 'checkout-api',
      from: '2026-01-01T10:00:00.000Z',
      to: '2026-01-01T11:30:00.000Z',
    });
    expect(found.map((c) => c.id)).toEqual(['C1']);
  });
});

describe('FakeLlm', () => {
  it('records requests and returns the scripted reply', async () => {
    const llm = new FakeLlm(() => '{"ok":true}');
    const reply = await llm.completeJson({ system: 's', prompt: 'p' });
    expect(reply).toBe('{"ok":true}');
    expect(llm.requests).toEqual([{ system: 's', prompt: 'p' }]);
  });
});

describe('FakeStore', () => {
  it('sets, gets and deletes values', async () => {
    const store = new FakeStore();
    await store.set('k', { a: 1 });
    expect(await store.get('k')).toEqual({ a: 1 });
    await store.delete('k');
    expect(await store.get('k')).toBeUndefined();
  });
});
