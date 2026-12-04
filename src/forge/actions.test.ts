import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adfDoc, FakeKvs, fakeProduct, type Responder } from './fakes';

const mocks = vi.hoisted(() => ({
  jira: null as unknown,
  confluence: null as unknown,
  kvs: null as unknown,
  asUserCalls: 0,
  asAppCalls: 0,
  llmReply: null as unknown,
  llmPrompts: [] as { model: string }[],
}));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const asUser = () => {
    mocks.asUserCalls += 1;
    return {
      requestJira: (mocks.jira as ReturnType<typeof fakeProduct>).request,
      requestConfluence: (mocks.confluence as ReturnType<typeof fakeProduct>).request,
    };
  };
  const asApp = () => {
    mocks.asAppCalls += 1;
    throw new Error('actions must not call product APIs as the app');
  };
  return { ...actual, default: { ...actual.default, asUser, asApp }, asUser, asApp };
});

vi.mock('@forge/kvs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/kvs')>();
  const proxy = new Proxy({}, { get: (_t, prop) => (mocks.kvs as Record<string | symbol, unknown>)[prop] });
  return { ...actual, kvs: proxy, default: proxy };
});

vi.mock('@forge/llm', () => ({
  chat: async (prompt: { model: string }) => {
    mocks.llmPrompts.push(prompt);
    if (mocks.llmReply instanceof Error) throw mocks.llmReply;
    return { choices: [{ finish_reason: 'end_turn', message: { role: 'assistant', content: JSON.stringify(mocks.llmReply) } }] };
  },
}));

const actions = await import('./actions');

const issue = (key: string, summary: string, resolved: string | null) => ({
  key,
  fields: {
    summary,
    description: adfDoc(summary),
    created: '2026-06-01T11:55:00.000+0000',
    resolutiondate: resolved,
    labels: ['incident', 'service-checkout-api'],
    comment: { comments: [] },
  },
});

const jiraResponder: Responder = (r) => {
  if (r.path.startsWith('/rest/api/3/issue/OPS-9')) return { status: 200, body: issue('OPS-9', 'Checkout 5xx after release', null) };
  if (r.path.startsWith('/rest/api/3/issue/INC-1?')) return { status: 200, body: issue('INC-1', 'Checkout 5xx after bad release', '2026-05-01T10:00:00.000+0000') };
  if (r.path.startsWith('/rest/api/3/issue/INC-2?')) return { status: 200, body: issue('INC-2', 'Search cache flush', '2026-05-02T10:00:00.000+0000') };
  if (r.path === '/rest/api/3/search/jql') {
    return { status: 200, body: { issues: [issue('INC-1', 'Checkout 5xx after bad release', '2026-05-01T10:00:00.000+0000'), issue('INC-2', 'Search cache flush', '2026-05-02T10:00:00.000+0000')], isLast: true } };
  }
  return { status: 404, body: {} };
};

beforeEach(() => {
  mocks.jira = fakeProduct(jiraResponder);
  mocks.confluence = fakeProduct(() => ({ status: 200, body: { results: [], _links: { base: 'https://site.example/wiki' } } }));
  mocks.kvs = new FakeKvs();
  mocks.asUserCalls = 0;
  mocks.asAppCalls = 0;
  mocks.llmReply = new Error('no LLM reply set');
  mocks.llmPrompts = [];
});

const fromIssue = { context: { cloudId: 'c', jira: { issueKey: 'OPS-9' } } };

describe('Forge action exports', () => {
  it('find-similar-incidents reads Jira as the user and returns plain JSON', async () => {
    const result = await actions.findSimilarIncidents(fromIssue);
    expect(result).toMatchObject({ ok: true, issueKey: 'OPS-9', similar: [{ key: 'INC-1' }] });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(mocks.asUserCalls).toBeGreaterThan(0);
    expect(mocks.asAppCalls).toBe(0);
  });

  it('find-runbooks returns an empty result with a message when Confluence has no runbooks', async () => {
    expect(await actions.findRunbooks(fromIssue)).toMatchObject({ ok: true, runbooks: [], message: expect.any(String) });
  });

  it('find-recent-changes reads change records from Forge storage', async () => {
    const kvs = mocks.kvs as FakeKvs;
    await kvs.set('change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1', {
      id: 'CHG-1',
      type: 'deploy',
      service: 'checkout-api',
      ref: 'checkout-api@3.8.0',
      title: 'Release 3.8.0',
      author: 'dev',
      at: '2026-06-01T11:40:00.000Z',
    });
    const result = await actions.findRecentChanges(fromIssue);
    expect(result).toMatchObject({ ok: true, changes: [{ id: 'CHG-1', minutesBefore: 15 }] });
  });

  it('get-investigation returns not found when nothing is stored', async () => {
    expect(await actions.getInvestigation(fromIssue)).toEqual({ ok: true, found: false, message: 'No investigation is stored for OPS-9 yet.' });
  });

  it('draft-postmortem returns a cited draft and writes nothing', async () => {
    const kvs = mocks.kvs as FakeKvs;
    await kvs.set('change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1', {
      id: 'CHG-1',
      type: 'deploy',
      service: 'checkout-api',
      ref: 'checkout-api@3.8.0',
      title: 'Release 3.8.0',
      author: 'dev',
      at: '2026-06-01T11:40:00.000Z',
    });
    const result = await actions.draftPostmortem(fromIssue);
    expect(result).toMatchObject({ ok: true, draft: { issueKey: 'OPS-9' } });
    const draft = (result as { draft: { markdown: string; hypotheses: { citations: string[] }[] } }).draft;
    expect(draft.markdown).toContain('[CHG-1]');
    expect(draft.markdown).toContain('[INC-1]');
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    for (const product of [mocks.jira, mocks.confluence] as ReturnType<typeof fakeProduct>[]) {
      expect(product.requests.every((r) => r.method === 'GET' || r.path === '/rest/api/3/search/jql')).toBe(true);
    }
    expect(mocks.asAppCalls).toBe(0);
  });

  it('investigate returns a result and makes no write request and no asApp call', async () => {
    const result = await actions.investigate(fromIssue);
    expect(result).toMatchObject({ ok: true });
    for (const product of [mocks.jira, mocks.confluence] as ReturnType<typeof fakeProduct>[]) {
      expect(product.requests.every((r) => r.method === 'GET' || r.path === '/rest/api/3/search/jql')).toBe(true);
    }
    expect(mocks.asAppCalls).toBe(0);
  });

  it('investigate asks the Forge LLM for hypotheses and stores the result in Forge storage', async () => {
    mocks.llmReply = { hypotheses: [{ text: 'The bad release came back', confidence: 0.6, citations: ['INC-1'] }] };
    const result = await actions.investigate(fromIssue);
    expect(result).toMatchObject({ ok: true, stored: true, mode: 'llm', model: 'claude-haiku-5-5', hypotheses: [{ title: 'The bad release came back' }] });
    expect(mocks.llmPrompts).toMatchObject([{ model: 'claude-haiku-5-5' }]);
    expect((mocks.kvs as FakeKvs).values.get('investigation:OPS-9')).toMatchObject({ mode: 'llm', issueKey: 'OPS-9' });
    expect(await actions.getInvestigation(fromIssue)).toMatchObject({ ok: true, found: true, investigation: { mode: 'llm' } });
  });

  it('investigate falls back to rule-based hypotheses when the Forge LLM call fails', async () => {
    mocks.llmReply = new Error('LLM quota exceeded');
    expect(await actions.investigate(fromIssue)).toMatchObject({ ok: true, mode: 'rule-based', fallbackReason: 'llm call failed: LLM quota exceeded' });
  });

  it('draft-postmortem asks for an issue and reports an unreadable one', async () => {
    expect(await actions.draftPostmortem({})).toEqual({ ok: false, error: 'Open an incident issue or give an issue key.' });
    expect(await actions.draftPostmortem({ issueKey: 'NOPE-1' })).toMatchObject({ ok: false });
  });

  it('turns a Jira error into an error result instead of throwing', async () => {
    mocks.jira = fakeProduct(() => ({ status: 500, body: { errorMessages: ['boom'] } }));
    expect(await actions.fetchComments(fromIssue)).toEqual({ ok: false, error: 'fetch-comments failed: Jira comments failed: 500 boom' });
  });
});
