import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { FakeKvs, fakeProduct, type Responder } from './fakes';

const state = vi.hoisted(() => ({ user: null as unknown, kvs: null as unknown }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const user = () => state.user as ReturnType<typeof fakeProduct>;
  const asUser = () => ({ requestJira: user().request, requestConfluence: user().request });
  return { ...actual, default: { ...actual.default, asUser }, asUser };
});

vi.mock('@forge/kvs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/kvs')>();
  const proxy = new Proxy({}, { get: (_t, prop) => (state.kvs as Record<string | symbol, unknown>)[prop] });
  return { ...actual, kvs: proxy, default: proxy };
});

vi.mock('@forge/llm', () => ({
  chat: async () => {
    throw new Error('admin actions must not call the LLM');
  },
}));

vi.mock('@forge/teamwork-graph', () => {
  const graph = {};
  return { graph, default: graph };
});

const { adminHandler } = await import('./admin');
const { issueDrafts } = await import('../core/seed/loader');

const PERMISSIONS_PATH = '/rest/api/3/mypermissions?permissions=ADMINISTER';
const DENIED = 'Only Jira administrators can use Incident Memory admin actions.';

function jiraAdmin(havePermission: boolean, rest: Responder = () => ({ status: 200, body: { values: [] } })): Responder {
  return (request) =>
    request.path === PERMISSIONS_PATH ? { status: 200, body: { permissions: { ADMINISTER: { key: 'ADMINISTER', havePermission } } } } : rest(request);
}

function useResponder(respond: Responder) {
  state.user = fakeProduct(respond);
  return state.user as ReturnType<typeof fakeProduct>;
}

const call = (functionKey: string, payload: Record<string, unknown> = {}) =>
  adminHandler({ call: { functionKey, payload }, context: {} } as never, undefined as never) as Promise<{ ok: boolean; error?: string; result?: unknown }>;

beforeEach(() => {
  state.kvs = new FakeKvs();
});

describe('adminHandler Jira admin check', () => {
  it.each([
    ['defaults', {}],
    ['load', { projectKey: 'INC', spaceKey: 'OPS' }],
    ['remove', { projectKey: 'INC', spaceKey: 'OPS' }],
    ['selfCheck', { issueKey: 'INC-1' }],
  ])('denies %s to a user without ADMINISTER and makes no other request', async (functionKey, payload) => {
    const fake = useResponder(jiraAdmin(false));
    expect(await call(functionKey, payload)).toEqual({ ok: false, error: DENIED });
    expect(fake.requests.map((r) => r.path)).toEqual([PERMISSIONS_PATH]);
  });

  it('denies when the permission check itself fails', async () => {
    const fake = useResponder((request) => (request.path === PERMISSIONS_PATH ? { status: 500, body: {} } : { status: 200, body: { values: [] } }));
    const reply = await call('defaults');
    expect(reply.ok).toBe(false);
    expect(fake.requests.map((r) => r.path)).toEqual([PERMISSIONS_PATH]);
  });

  it('denies when the response has no ADMINISTER entry', async () => {
    const fake = useResponder((request) => (request.path === PERMISSIONS_PATH ? { status: 200, body: { permissions: {} } } : { status: 200, body: { values: [] } }));
    expect(await call('defaults')).toEqual({ ok: false, error: DENIED });
    expect(fake.requests.map((r) => r.path)).toEqual([PERMISSIONS_PATH]);
  });

  it('denies when havePermission is the string "true" rather than the boolean', async () => {
    const fake = useResponder((request) =>
      request.path === PERMISSIONS_PATH
        ? { status: 200, body: { permissions: { ADMINISTER: { key: 'ADMINISTER', havePermission: 'true' } } } }
        : { status: 200, body: { values: [] } },
    );
    expect(await call('defaults')).toEqual({ ok: false, error: DENIED });
    expect(fake.requests.map((r) => r.path)).toEqual([PERMISSIONS_PATH]);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'ADMINISTER'],
    ['permissions: null', { permissions: null }],
  ])('denies when the permission response body is %s', async (_label, body) => {
    const fake = useResponder((request) => (request.path === PERMISSIONS_PATH ? { status: 200, body } : { status: 200, body: { values: [] } }));
    const reply = await call('defaults');
    expect(reply.ok).toBe(false);
    expect(fake.requests.map((r) => r.path)).toEqual([PERMISSIONS_PATH]);
  });

  it('runs the action for a Jira admin, checking permission first and as the user', async () => {
    const fake = useResponder(jiraAdmin(true, () => ({ status: 200, body: { values: [{ key: 'INC', name: 'Incidents' }] } })));
    expect(await call('defaults')).toEqual({ ok: true, result: { projects: [{ key: 'INC', name: 'Incidents' }] } });
    expect(fake.requests.map((r) => r.path)).toEqual([PERMISSIONS_PATH, '/rest/api/3/project/search?maxResults=50']);
  });
});

describe('adminHandler load and remove time budget', () => {
  function siteWithSlowIssueCreates(msPerCreate: number, options: { msPerDelete?: number; searchLags?: boolean } = {}) {
    const issues = new Map<string, { summary: string; labels: string[] }>();
    const bornAtSearch = new Map<string, number>();
    let searches = 0;
    let n = 0;
    const respond: Responder = ({ path, method, body }) => {
      const b = body as { fields?: { summary: string; labels: string[] }; update?: { labels: Array<{ add: string }> } } | undefined;
      if (path === '/rest/api/3/search/jql') {
        searches += 1;
        const visible = [...issues].filter(([key]) => !options.searchLags || bornAtSearch.get(key)! < searches - 1);
        return { status: 200, body: { issues: visible.map(([key, i]) => ({ key, fields: { labels: i.labels, summary: i.summary, created: '2026-12-01T10:00:00.000Z' } })) } };
      }
      if (path === '/rest/api/3/project/INC') return { status: 200, body: { issueTypes: [{ id: '10001', name: 'Task' }] } };
      if (path === '/rest/api/3/issue' && method === 'POST') {
        vi.setSystemTime(Date.now() + msPerCreate);
        const key = `INC-${(n += 1)}`;
        issues.set(key, { summary: b!.fields!.summary, labels: [...b!.fields!.labels] });
        bornAtSearch.set(key, searches);
        return { status: 201, body: { key } };
      }
      const issuePath = /^\/rest\/api\/3\/issue\/(INC-\d+)(\/\w+)?/.exec(path);
      if (issuePath && method === 'PUT') {
        issues.get(issuePath[1]!)!.labels.push(...b!.update!.labels.map((l) => l.add));
        return { status: 204, body: {} };
      }
      if (issuePath && method === 'DELETE') {
        vi.setSystemTime(Date.now() + (options.msPerDelete ?? 0));
        return { status: issues.delete(issuePath[1]!) ? 204 : 404, body: {} };
      }
      if (issuePath?.[2] === '/transitions' && method === 'GET') return { status: 200, body: { transitions: [{ id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } }] } };
      if (issuePath && !issuePath[2] && method === 'GET') return { status: issues.has(issuePath[1]!) ? 200 : 404, body: {} };
      if (issuePath) return { status: 201, body: {} };
      if (path.startsWith('/wiki/rest/api/content/search')) return { status: 200, body: { results: [] } };
      if (path.startsWith('/wiki/api/v2/spaces?keys=') && method === 'GET') return { status: 200, body: { results: [{ id: '42', key: 'OPS' }] } };
      if (path === '/wiki/api/v2/pages' && method === 'POST') return { status: 200, body: { id: '9001' } };
      if (path === '/wiki/rest/api/content/9001/label' && method === 'POST') return { status: 200, body: { results: [] } };
      throw new Error(`unexpected ${method} ${path}`);
    };
    return { issues, fake: useResponder(jiraAdmin(true, respond)) };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-12T09:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  type Progress = { done: boolean; remaining: number; issuesCreated: string[]; graph: string | null };

  it('stops a slow load before Forge would time it out and finishes it on later calls', async () => {
    const { issues, fake } = siteWithSlowIssueCreates(3_000);
    await (state.kvs as FakeKvs).set('graph:connection', { connectionId: 'conn-1', name: 'demo' });
    const first = (await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress };
    expect(first.ok).toBe(true);
    expect(first.result.done).toBe(false);
    expect(first.result.remaining).toBeGreaterThan(0);
    expect(issues.size).toBeGreaterThan(0);
    expect(issues.size).toBeLessThan(13);
    expect(first.result.graph).toBeNull();

    const replies = [first];
    while (!replies.at(-1)!.result.done && replies.length < 20) replies.push((await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress });
    expect(replies.at(-1)!.result).toMatchObject({ done: true, remaining: 0 });
    expect(replies.at(-1)!.result.graph).toMatch(/Teamwork Graph/);
    expect(issues.size).toBe(13);
    expect(replies.flatMap((r) => r.result.issuesCreated)).toHaveLength(13);
    expect(fake.requests.filter((r) => r.path === '/rest/api/3/project/INC').length).toBe(replies.filter((r) => r.result.issuesCreated.length > 0).length);
  });

  it('does not duplicate an issue a timed-out run left without its seed marker', async () => {
    const { issues, fake } = siteWithSlowIssueCreates(0);
    issues.set('INC-77', { summary: issueDrafts('2026-12-12T09:00:00.000Z')[0]!.summary, labels: ['incident', 'im-demo'] });
    const reply = (await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress };
    expect(reply.result.done).toBe(true);
    expect(issues.size).toBe(13);
    expect(fake.requests.find((r) => r.path === '/rest/api/3/search/jql')!.body).toMatchObject({ fields: expect.arrayContaining(['summary']) });
  });

  it('does not duplicate issues when the search has not caught up with the previous call', async () => {
    const { issues } = siteWithSlowIssueCreates(3_000, { searchLags: true });
    const replies: Array<{ ok: true; result: Progress }> = [];
    do replies.push((await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress });
    while (!replies.at(-1)!.result.done && replies.length < 20);
    expect(replies.at(-1)!.result.done).toBe(true);
    expect(replies.length).toBeGreaterThan(2);
    expect(issues.size).toBe(13);
    expect(new Set([...issues.values()].map((i) => i.summary)).size).toBe(13);
  });

  it('removes issues the search has not caught up with yet', async () => {
    const { issues } = siteWithSlowIssueCreates(0, { searchLags: true });
    expect(((await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { result: Progress }).result.done).toBe(true);
    const reply = (await call('remove', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress & { issuesDeleted: number } };
    expect(reply.result).toMatchObject({ done: true, issuesDeleted: 13 });
    expect(issues.size).toBe(0);
    expect([...(state.kvs as FakeKvs).values.keys()].filter((k) => k.startsWith('seed:created:'))).toEqual([]);
  });

  it('deletes the demo deployments from the Teamwork Graph only on the remove call that finishes', async () => {
    const { graph } = (await import('@forge/teamwork-graph')) as unknown as { graph: Record<string, unknown> };
    const deleted = vi.fn(async () => ({ success: true }));
    graph.deleteObjectsByExternalId = deleted;
    onTestFinished(() => {
      delete graph.deleteObjectsByExternalId;
    });
    siteWithSlowIssueCreates(0, { msPerDelete: 3_000 });
    expect(((await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { result: Progress }).result.done).toBe(true);
    await (state.kvs as FakeKvs).set('graph:connection', { connectionId: 'conn-1', name: 'demo' });

    const first = (await call('remove', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress };
    expect(first.result.done).toBe(false);
    expect(first.result.graph).toBeNull();
    expect(deleted).not.toHaveBeenCalled();

    const replies = [first];
    while (!replies.at(-1)!.result.done && replies.length < 20) replies.push((await call('remove', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress });
    expect(replies.at(-1)!.result.graph).toMatch(/Removed \d+ demo deployments/);
    expect(deleted).toHaveBeenCalledTimes(1);
  });

  it('removes in budgeted calls too', async () => {
    const { issues } = siteWithSlowIssueCreates(0);
    expect(((await call('load', { projectKey: 'INC', spaceKey: 'OPS' })) as { result: Progress }).result.done).toBe(true);
    const reply = (await call('remove', { projectKey: 'INC', spaceKey: 'OPS' })) as { ok: true; result: Progress };
    expect(reply.result).toMatchObject({ done: true, remaining: 0 });
    expect(issues.size).toBe(0);
  });
});
