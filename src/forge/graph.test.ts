import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphDeploymentObject } from '../core/ports';
import { FakeKvs, fakeProduct, type Responder } from './fakes';

const state = vi.hoisted(() => ({
  kvs: null as unknown,
  user: null as unknown,
  app: null as unknown,
  sdk: {
    setObjects: [] as unknown[],
    deletes: [] as unknown[],
    setReply: (_request: { objects: unknown[] }): unknown => ({ success: true, results: { accepted: [], rejected: [] } }),
    deleteReply: (): unknown => ({ success: true }),
  },
}));

vi.mock('@forge/kvs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/kvs')>();
  const proxy = new Proxy({}, { get: (_t, prop) => (state.kvs as Record<string | symbol, unknown>)[prop] });
  return { ...actual, kvs: proxy, default: proxy };
});

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const asUser = () => ({ requestJira: (state.user as ReturnType<typeof fakeProduct>).request });
  const asApp = () => ({ requestJira: (state.app as ReturnType<typeof fakeProduct>).request });
  return { ...actual, default: { ...actual.default, asUser, asApp }, asUser, asApp };
});

vi.mock('@forge/teamwork-graph', () => {
  const graph = {
    setObjects: async (request: { objects: unknown[] }) => {
      state.sdk.setObjects.push(structuredClone(request));
      return state.sdk.setReply(request);
    },
    deleteObjectsByExternalId: async (request: unknown) => {
      state.sdk.deletes.push(structuredClone(request));
      return state.sdk.deleteReply();
    },
  };
  return { graph, default: graph };
});

const { CONNECTION_KEY, ForgeGraph, graphAfterLoad, graphAfterRemove, onConnectionChange, removeFromGraph, syncIfConnected } = await import('./graph');

const SITE = 'https://example.atlassian.net';

const deployment = (id: string): GraphDeploymentObject => ({
  schemaVersion: '2.0',
  id,
  updateSequenceNumber: 1,
  displayName: id,
  description: id,
  url: `${SITE}/x`,
  createdAt: '2026-06-01T11:40:00.000Z',
  lastUpdatedAt: '2026-06-01T11:40:00.000Z',
  permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
  'atlassian:deployment': {
    deploymentSequenceNumber: 1,
    label: id,
    state: 'SUCCESSFUL',
    pipeline: { id: 'p', displayName: 'p', url: `${SITE}/x` },
    environment: { id: 'production', displayName: 'Production', type: 'PRODUCTION' },
  },
});

const jiraResponder =
  (issues: unknown[]): Responder =>
  (request) => {
    if (request.path === '/rest/api/3/serverInfo') return { status: 200, body: { baseUrl: SITE } };
    if (request.path === '/rest/api/3/search/jql') return { status: 200, body: { issues, isLast: true } };
    return { status: 404, body: {} };
  };

const liveIssue = {
  key: 'KAN-9',
  fields: { summary: 'Checkout 5xx', created: '2026-06-01T12:00:00.000+0000', resolutiondate: null, labels: ['incident', 'service-checkout-api'], components: [] },
};

let kvs: FakeKvs;
beforeEach(() => {
  kvs = new FakeKvs();
  state.kvs = kvs;
  state.user = fakeProduct(jiraResponder([liveIssue]));
  state.app = fakeProduct(jiraResponder([liveIssue]));
  state.sdk.setObjects = [];
  state.sdk.deletes = [];
  state.sdk.setReply = (request) => ({ success: true, results: { accepted: request.objects.map(() => ({})), rejected: [] } });
  state.sdk.deleteReply = () => ({ success: true });
  kvs.values.set('change:checkout-api:2026-06-01T11:40:00.000Z:CHG-301', {
    id: 'CHG-301',
    type: 'deploy',
    service: 'checkout-api',
    ref: 'checkout-api@3.8.0',
    title: 'Release checkout-api 3.8.0',
    author: 'dana.dev',
    at: '2026-06-01T11:40:00.000Z',
  });
  kvs.values.set('change:checkout-api:2026-06-01T09:00:00.000Z:CHG-303', {
    id: 'CHG-303',
    type: 'commit',
    service: 'checkout-api',
    ref: 'a1b2c3d',
    title: 'Refactor',
    author: 'lee.dev',
    at: '2026-06-01T09:00:00.000Z',
  });
  kvs.values.set('investigation:KAN-9', { not: 'a change' });
});

describe('ForgeGraph', () => {
  it('sends objects with the connection id and maps rejected keys and errors', async () => {
    state.sdk.setReply = () => ({
      success: true,
      results: {
        accepted: [{ entityType: 'atlassian:deployment', entityId: { id: 'CHG-1' } }],
        rejected: [{ key: { entityType: 'atlassian:deployment', entityId: { id: 'CHG-2' } }, errors: [{ key: 'url', message: 'invalid' }] }],
      },
    });

    const result = await new ForgeGraph().setObjects('conn-1', [deployment('CHG-1'), deployment('CHG-2')]);

    expect(state.sdk.setObjects).toEqual([{ connectionId: 'conn-1', objects: [deployment('CHG-1'), deployment('CHG-2')] }]);
    expect(result).toEqual({ ok: true, accepted: 1, rejected: [{ id: 'CHG-2', errors: ['url: invalid'] }] });
  });

  it('returns the SDK error when the call fails', async () => {
    state.sdk.setReply = () => ({ success: false, error: 'Forbidden: app not allowed' });

    expect(await new ForgeGraph().setObjects('conn-1', [deployment('CHG-1')])).toEqual({ ok: false, error: 'Forbidden: app not allowed' });
  });

  it('describes the original SDK error with class, status and response body instead of only the summary text', async () => {
    const originalError = Object.assign(new Error('Bad Request - invalid entity'), {
      name: 'ForgeTeamWorkGraphAPIError',
      status: 400,
      responseBody: { message: 'environment.type invalid' },
    });
    state.sdk.setReply = () => ({ success: false, error: 'Failed to set objects: Bad Request - invalid entity', originalError });

    expect(await new ForgeGraph().setObjects('conn-1', [deployment('CHG-1')])).toEqual({
      ok: false,
      error: 'ForgeTeamWorkGraphAPIError (HTTP 400): Bad Request - invalid entity {"message":"environment.type invalid"}',
    });
  });

  it('deletes in batches of 100 and never sends an empty delete', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `CHG-${i}`);

    await new ForgeGraph().deleteObjects('conn-1', 'atlassian:deployment', ids);
    await new ForgeGraph().deleteObjects('conn-1', 'atlassian:deployment', []);

    expect(state.sdk.deletes).toEqual([
      { connectionId: 'conn-1', objectType: 'atlassian:deployment', externalIds: ids.slice(0, 100) },
      { connectionId: 'conn-1', objectType: 'atlassian:deployment', externalIds: ids.slice(100) },
    ]);
  });

  it('throws when a delete fails so the caller can report it', async () => {
    state.sdk.deleteReply = () => ({ success: false, error: 'not found' });

    await expect(new ForgeGraph().deleteObjects('conn-1', 'atlassian:deployment', ['CHG-1'])).rejects.toThrow('Teamwork Graph delete failed: not found');
  });
});

describe('onConnectionChange', () => {
  it('stores the connection and ingests every stored change without searching Jira or linking incidents, because the app can see restricted issues and the objects are workspace-visible', async () => {
    const response = await onConnectionChange({ action: 'CREATED', connectionId: 'conn-1', name: 'Incident Memory changes' });

    expect(kvs.values.get(CONNECTION_KEY)).toEqual({ connectionId: 'conn-1', name: 'Incident Memory changes' });
    expect(state.sdk.setObjects).toHaveLength(1);
    const sent = (state.sdk.setObjects[0] as { connectionId: string; objects: GraphDeploymentObject[] });
    expect(sent.connectionId).toBe('conn-1');
    expect(sent.objects.map((o) => o.id)).toEqual(['CHG-301']);
    expect(sent.objects[0]!.associations).toBeUndefined();
    expect((state.app as ReturnType<typeof fakeProduct>).requests.map((r) => r.path)).toEqual(['/rest/api/3/serverInfo']);
    expect((state.user as ReturnType<typeof fakeProduct>).requests).toEqual([]);
    expect(response).toEqual({ success: true, message: 'Sent 1 deployments to the Teamwork Graph: 1 accepted, 0 rejected, 1 skipped, 0 failed batches.' });
  });

  it('forgets the connection on DELETED without calling the graph, since Atlassian removes the data itself', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });

    const response = await onConnectionChange({ action: 'DELETED', connectionId: 'conn-1', name: 'x' });

    expect(kvs.values.has(CONNECTION_KEY)).toBe(false);
    expect(state.sdk.setObjects).toEqual([]);
    expect(response).toEqual({ success: true, message: 'Connection conn-1 removed.' });
  });

  it('ignores a DELETED event for a connection other than the stored one', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-2', name: 'x' });

    await onConnectionChange({ action: 'DELETED', connectionId: 'conn-1', name: 'x' });

    expect(kvs.values.get(CONNECTION_KEY)).toEqual({ connectionId: 'conn-2', name: 'x' });
  });

  it('keeps the connection and reports the error when ingestion fails', async () => {
    state.app = fakeProduct(() => ({ status: 500, body: { errorMessages: ['Jira down'] } }));

    const response = await onConnectionChange({ action: 'UPDATED', connectionId: 'conn-1', name: 'x' });

    expect(kvs.values.get(CONNECTION_KEY)).toEqual({ connectionId: 'conn-1', name: 'x' });
    expect(response).toEqual({ success: true, message: 'Connection saved, but ingestion failed: Jira server info failed: 500 Jira down' });
  });

  it('rejects a request without a connection id', async () => {
    expect(await onConnectionChange({ action: 'CREATED', name: 'x' })).toEqual({ success: false, message: 'connectionId is missing' });
    expect(kvs.values.has(CONNECTION_KEY)).toBe(false);
  });

  it('rejects an unknown action', async () => {
    expect(await onConnectionChange({ action: 'PAUSED', connectionId: 'conn-1', name: 'x' })).toEqual({ success: false, message: 'Unknown action PAUSED' });
  });
});

describe('syncIfConnected', () => {
  it('does nothing when no connection is configured', async () => {
    expect(await syncIfConnected('user')).toBeNull();
    expect(state.sdk.setObjects).toEqual([]);
  });

  it('syncs as the signed-in user when called from the admin page', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });

    const report = await syncIfConnected('user');

    expect(report).toMatchObject({ connectionId: 'conn-1', sent: 1, accepted: 1 });
    expect((state.user as ReturnType<typeof fakeProduct>).requests.map((r) => r.path)).toEqual(['/rest/api/3/search/jql', '/rest/api/3/serverInfo']);
    expect((state.app as ReturnType<typeof fakeProduct>).requests).toEqual([]);
  });
});

describe('graphAfterLoad', () => {
  it('returns null when no connection is configured', async () => {
    expect(await graphAfterLoad()).toBeNull();
  });

  it('summarises the sync when connected', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });

    expect(await graphAfterLoad()).toBe('Sent 1 deployments to the Teamwork Graph: 1 accepted, 0 rejected, 1 skipped, 0 failed batches.');
  });

  it('reports a failure as text instead of failing the demo load', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });
    state.user = fakeProduct(() => ({ status: 500, body: { errorMessages: ['Jira down'] } }));

    expect(await graphAfterLoad()).toBe('Teamwork Graph update failed: Jira search failed: 500 Jira down');
  });

  it('shows the first ingestion failure after the counts', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });
    state.sdk.setReply = () => ({ success: false, error: 'Failed to set objects: Forbidden - app not allowed', originalError: Object.assign(new Error('Forbidden - app not allowed'), { name: 'ForgeTeamWorkGraphAPIError', status: 403 }) });

    expect(await graphAfterLoad()).toBe(
      'Sent 1 deployments to the Teamwork Graph: 0 accepted, 0 rejected, 1 skipped, 1 failed batches. First failure: ForgeTeamWorkGraphAPIError (HTTP 403): Forbidden - app not allowed',
    );
  });

  it('shows a failure the SDK throws before sending, such as its own request validation', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });
    state.sdk.setReply = () => {
      throw Object.assign(new Error('Bulk ingestion supports maximum 100 objects. Received 101'), { name: 'ForgeTeamWorkGraphValidationError' });
    };

    expect(await graphAfterLoad()).toBe(
      'Sent 1 deployments to the Teamwork Graph: 0 accepted, 0 rejected, 1 skipped, 1 failed batches. First failure: ForgeTeamWorkGraphValidationError: Bulk ingestion supports maximum 100 objects. Received 101',
    );
  });
});

describe('graphAfterRemove', () => {
  it('returns null when no connection is configured', async () => {
    expect(await graphAfterRemove(['CHG-301'])).toBeNull();
  });

  it('reports how many demo deployments it removed', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });

    expect(await graphAfterRemove(['CHG-301', 'CHG-302'])).toBe('Removed 2 demo deployments from the Teamwork Graph.');
  });

  it('reports a failed delete as text', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });
    state.sdk.deleteReply = () => ({ success: false, error: 'not found' });

    expect(await graphAfterRemove(['CHG-301'])).toBe('Teamwork Graph update failed: Teamwork Graph delete failed: not found');
  });
});

describe('removeFromGraph', () => {
  it('deletes the given deployments when connected', async () => {
    kvs.values.set(CONNECTION_KEY, { connectionId: 'conn-1', name: 'x' });

    expect(await removeFromGraph(['CHG-301'])).toBe(1);

    expect(state.sdk.deletes).toEqual([{ connectionId: 'conn-1', objectType: 'atlassian:deployment', externalIds: ['CHG-301'] }]);
  });

  it('does nothing when no connection is configured', async () => {
    expect(await removeFromGraph(['CHG-301'])).toBe(0);
    expect(state.sdk.deletes).toEqual([]);
  });
});
