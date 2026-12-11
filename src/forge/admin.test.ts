import { beforeEach, describe, expect, it, vi } from 'vitest';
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
