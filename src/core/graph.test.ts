import { describe, expect, it } from 'vitest';
import { describeGraphFailure, suspectLinks, syncChangesToGraph, toGraphObjects, type GraphSyncInput } from './graph';
import { FakeGraph } from './ports';
import type { ChangeRecord, ChangeType, IncidentRecord } from './types';

const SITE = 'https://example.atlassian.net';
const NOW = '2026-06-01T12:00:00.000Z';

const change = (id: string, type: ChangeType, at: string, overrides: Partial<ChangeRecord> = {}): ChangeRecord => ({
  id,
  type,
  service: 'checkout-api',
  ref: `ref-${id}`,
  title: `Title ${id}`,
  author: 'dana.dev',
  at,
  ...overrides,
});

const incident = (issueKey: string, createdAt: string, service = 'checkout-api'): IncidentRecord => ({
  issueKey,
  summary: `Incident ${issueKey}`,
  description: '',
  service,
  createdAt,
  resolvedAt: null,
  comments: [],
  runbookIds: [],
  changeIds: [],
});

const input = (overrides: Partial<GraphSyncInput> = {}): GraphSyncInput => ({
  connectionId: 'conn-1',
  changes: [],
  incidents: [],
  siteUrl: SITE,
  now: NOW,
  ...overrides,
});

describe('toGraphObjects', () => {
  it('maps a deploy to an atlassian:deployment object in production visible to the whole site', () => {
    const deploy = change('CHG-301', 'deploy', '2026-06-01T11:40:00.000Z', {
      ref: 'checkout-api@3.8.0',
      title: 'Release checkout-api 3.8.0',
      diffSummary: '42 files changed.',
      url: 'https://ci.example.com/deploys/301',
    });

    const { objects, skipped } = toGraphObjects([deploy], new Map(), { siteUrl: SITE, now: NOW });

    expect(skipped).toEqual([]);
    expect(objects).toEqual([
      {
        schemaVersion: '2.0',
        id: 'CHG-301',
        updateSequenceNumber: Date.parse(NOW),
        displayName: 'Release checkout-api 3.8.0',
        description: '42 files changed. (deploy by dana.dev)',
        url: 'https://ci.example.com/deploys/301',
        createdAt: '2026-06-01T11:40:00.000Z',
        lastUpdatedAt: '2026-06-01T11:40:00.000Z',
        permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
        'atlassian:deployment': {
          deploymentSequenceNumber: Date.parse('2026-06-01T11:40:00.000Z') / 1000,
          label: 'checkout-api@3.8.0',
          state: 'SUCCESSFUL',
          pipeline: { id: 'checkout-api:deploy', displayName: 'checkout-api deploys', url: 'https://ci.example.com/deploys/301' },
          environment: { id: 'production', displayName: 'Production', type: 'PRODUCTION' },
        },
      },
    ]);
  });

  it('maps a config change to a deployment on its own config pipeline so sequence numbers never clash with deploys', () => {
    const { objects } = toGraphObjects([change('CHG-302', 'config', '2026-06-01T09:00:00.000Z')], new Map(), { siteUrl: SITE, now: NOW });

    expect(objects[0]!['atlassian:deployment'].pipeline).toMatchObject({ id: 'checkout-api:config', displayName: 'checkout-api config changes' });
  });

  it('falls back to a Jira search for the service incidents when the change has no source URL', () => {
    const { objects } = toGraphObjects([change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z')], new Map(), { siteUrl: `${SITE}/`, now: NOW });

    const expected = `${SITE}/issues/?jql=${encodeURIComponent('labels = "incident" AND labels = "service-checkout-api"')}`;
    expect(objects[0]!.url).toBe(expected);
    expect(objects[0]!['atlassian:deployment'].pipeline.url).toBe(expected);
  });

  it('uses the title as description when there is no diff summary', () => {
    const { objects } = toGraphObjects([change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z')], new Map(), { siteUrl: SITE, now: NOW });

    expect(objects[0]!.description).toBe('Title CHG-1 (deploy by dana.dev)');
  });

  it('skips commits and pull requests with a reason, because atlassian:commit needs a repository and file list the records do not carry', () => {
    const { objects, skipped } = toGraphObjects(
      [change('CHG-303', 'commit', '2026-06-01T09:00:00.000Z'), change('CHG-310', 'pr', '2026-06-01T09:00:00.000Z')],
      new Map(),
      { siteUrl: SITE, now: NOW },
    );

    expect(objects).toEqual([]);
    expect(skipped).toEqual([
      { id: 'CHG-303', reason: 'commit records are not ingested: they carry no repository or file list' },
      { id: 'CHG-310', reason: 'pr records are not ingested: they carry no repository or file list' },
    ]);
  });

  it('skips a record whose time cannot be parsed', () => {
    const { objects, skipped } = toGraphObjects([change('CHG-1', 'deploy', 'yesterday')], new Map(), { siteUrl: SITE, now: NOW });

    expect(objects).toEqual([]);
    expect(skipped).toEqual([{ id: 'CHG-1', reason: 'time "yesterday" is not a valid ISO date' }]);
  });

  it('keeps the first record of a duplicated id and skips the rest', () => {
    const { objects, skipped } = toGraphObjects(
      [change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z'), change('CHG-1', 'deploy', '2026-06-01T10:00:00.000Z')],
      new Map(),
      { siteUrl: SITE, now: NOW },
    );

    expect(objects.map((o) => o.createdAt)).toEqual(['2026-06-01T09:00:00.000Z']);
    expect(skipped).toEqual([{ id: 'CHG-1', reason: 'duplicate id' }]);
  });

  it('skips a second deploy in the same second on the same pipeline, since the deployment sequence number must be unique', () => {
    const { objects, skipped } = toGraphObjects(
      [
        change('CHG-1', 'deploy', '2026-06-01T09:00:00.100Z'),
        change('CHG-2', 'deploy', '2026-06-01T09:00:00.900Z'),
        change('CHG-3', 'deploy', '2026-06-01T09:00:00.500Z', { service: 'payments-service' }),
        change('CHG-4', 'config', '2026-06-01T09:00:00.500Z'),
      ],
      new Map(),
      { siteUrl: SITE, now: NOW },
    );

    expect(objects.map((o) => o.id)).toEqual(['CHG-1', 'CHG-3', 'CHG-4']);
    expect(skipped).toEqual([{ id: 'CHG-2', reason: 'another change on pipeline checkout-api:deploy has the same second (CHG-1)' }]);
  });

  it('associates a deployment with the Jira incidents it is a suspect for', () => {
    const links = new Map([['CHG-1', ['KAN-7', 'KAN-12']]]);

    const { objects } = toGraphObjects([change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z'), change('CHG-2', 'deploy', '2026-06-01T10:00:00.000Z')], links, {
      siteUrl: SITE,
      now: NOW,
    });

    expect(objects[0]!.associations).toEqual({
      updateSequenceNumber: Date.parse(NOW),
      lastUpdatedAt: NOW,
      set: [{ associationType: 'issueIdOrKeys', values: ['KAN-7', 'KAN-12'] }],
    });
    expect(objects[1]).not.toHaveProperty('associations');
  });

  it('caps associations at 500 issue keys per object', () => {
    const keys = Array.from({ length: 501 }, (_, i) => `KAN-${i + 1}`);

    const { objects } = toGraphObjects([change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z')], new Map([['CHG-1', keys]]), { siteUrl: SITE, now: NOW });

    expect(objects[0]!.associations!.set[0]!.values).toEqual(keys.slice(0, 500));
  });
});

describe('suspectLinks', () => {
  it('links each incident to the same suspect changes the find-recent-changes action reports', () => {
    const changes = [
      change('CHG-1', 'deploy', '2026-06-01T11:40:00.000Z'),
      change('CHG-2', 'config', '2026-06-01T09:00:00.000Z'),
      change('CHG-3', 'deploy', '2026-06-01T11:50:00.000Z', { service: 'payments-service' }),
      change('CHG-4', 'deploy', '2026-06-01T12:10:00.000Z'),
      change('CHG-5', 'deploy', '2026-05-20T12:00:00.000Z'),
    ];
    const incidents = [incident('KAN-1', '2026-06-01T12:00:00.000Z'), incident('KAN-2', '2026-06-01T12:05:00.000Z')];

    const links = suspectLinks(incidents, changes);

    expect(Object.fromEntries(links)).toEqual({ 'CHG-1': ['KAN-1', 'KAN-2'], 'CHG-2': ['KAN-1', 'KAN-2'] });
  });

  it('keeps only the three closest changes per incident', () => {
    const changes = ['10', '20', '30', '40'].map((m, i) => change(`CHG-${i + 1}`, 'deploy', `2026-06-01T11:${m}:00.000Z`));

    const links = suspectLinks([incident('KAN-1', '2026-06-01T12:00:00.000Z')], changes);

    expect([...links.keys()].sort()).toEqual(['CHG-2', 'CHG-3', 'CHG-4']);
  });
});

describe('syncChangesToGraph', () => {
  it('sends nothing and reports zero when there are no ingestible changes, because the SDK rejects an empty batch', async () => {
    const graph = new FakeGraph();

    const report = await syncChangesToGraph(graph, input({ changes: [change('CHG-1', 'commit', '2026-06-01T09:00:00.000Z')] }));

    expect(graph.calls).toEqual([]);
    expect(report).toEqual({
      connectionId: 'conn-1',
      sent: 0,
      accepted: 0,
      rejected: [],
      skipped: [{ id: 'CHG-1', reason: 'commit records are not ingested: they carry no repository or file list' }],
      failedBatches: [],
      firstFailure: null,
      linkedIncidents: 0,
    });
  });

  it('sends at most 100 objects per call', async () => {
    const graph = new FakeGraph();
    const start = Date.parse('2026-06-01T00:00:00.000Z');
    const changes = Array.from({ length: 205 }, (_, i) => change(`CHG-${i}`, 'deploy', new Date(start + i * 60_000).toISOString()));

    const report = await syncChangesToGraph(graph, input({ changes }));

    expect(graph.calls.map((c) => c.objects.length)).toEqual([100, 100, 5]);
    expect(graph.calls.every((c) => c.connectionId === 'conn-1')).toBe(true);
    expect(report).toMatchObject({ sent: 205, accepted: 205, failedBatches: [] });
  });

  it('reports objects the graph rejects with their errors', async () => {
    const graph = new FakeGraph((objects) => ({
      ok: true,
      accepted: objects.length - 1,
      rejected: [{ id: objects[0]!.id, errors: ['url: must be https'] }],
    }));

    const report = await syncChangesToGraph(graph, input({ changes: [change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z'), change('CHG-2', 'deploy', '2026-06-01T10:00:00.000Z')] }));

    expect(report).toMatchObject({ sent: 2, accepted: 1, rejected: [{ id: 'CHG-1', errors: ['url: must be https'] }] });
  });

  it('keeps going after a failed or throwing batch and reports which ids it lost', async () => {
    let call = 0;
    const graph = new FakeGraph((objects) => {
      call += 1;
      if (call === 1) return { ok: false, error: '403 app is not allowed to ingest' };
      if (call === 2) throw new Error('network down');
      return { ok: true, accepted: objects.length, rejected: [] };
    });
    const start = Date.parse('2026-06-01T00:00:00.000Z');
    const changes = Array.from({ length: 201 }, (_, i) => change(`CHG-${i}`, 'deploy', new Date(start + i * 60_000).toISOString()));

    const report = await syncChangesToGraph(graph, input({ changes }));

    expect(graph.calls).toHaveLength(3);
    expect(report.accepted).toBe(1);
    expect(report.failedBatches.map((b) => [b.ids.length, b.ids[0], b.error])).toEqual([
      [100, 'CHG-0', '403 app is not allowed to ingest'],
      [100, 'CHG-100', 'Error: network down'],
    ]);
    expect(report.firstFailure).toBe('403 app is not allowed to ingest');
  });

  it('reports the first rejection as the first failure when no batch failed', async () => {
    const graph = new FakeGraph((objects) => ({ ok: true, accepted: 0, rejected: objects.map((o) => ({ id: o.id, errors: ['environment.type: invalid value'] })) }));

    const report = await syncChangesToGraph(graph, input({ changes: [change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z')] }));

    expect(report.firstFailure).toBe('CHG-1 rejected: environment.type: invalid value');
  });

  it('describes a thrown SDK error with its class and status in the failed batch', async () => {
    const graph = new FakeGraph(() => {
      throw Object.assign(new Error('Forbidden - app not allowlisted'), { name: 'ForgeTeamWorkGraphAPIError', status: 403 });
    });

    const report = await syncChangesToGraph(graph, input({ changes: [change('CHG-1', 'deploy', '2026-06-01T09:00:00.000Z')] }));

    expect(report.failedBatches[0]!.error).toBe('ForgeTeamWorkGraphAPIError (HTTP 403): Forbidden - app not allowlisted');
    expect(report.firstFailure).toBe('ForgeTeamWorkGraphAPIError (HTTP 403): Forbidden - app not allowlisted');
  });

  it('counts the incidents linked to at least one ingested deployment', async () => {
    const graph = new FakeGraph();

    const report = await syncChangesToGraph(
      graph,
      input({
        changes: [change('CHG-1', 'deploy', '2026-06-01T11:40:00.000Z'), change('CHG-2', 'commit', '2026-06-01T11:45:00.000Z')],
        incidents: [incident('KAN-1', '2026-06-01T12:00:00.000Z'), incident('KAN-2', '2026-06-01T11:46:00.000Z', 'search'), incident('KAN-3', '2026-06-01T11:46:00.000Z')],
      }),
    );

    expect(graph.calls[0]!.objects[0]!.associations!.set[0]!.values).toEqual(['KAN-1', 'KAN-3']);
    expect(report.linkedIncidents).toBe(2);
  });
});

describe('describeGraphFailure', () => {
  it('keeps a plain string', () => {
    expect(describeGraphFailure('Failed to set objects: Bad Request - bad url')).toBe('Failed to set objects: Bad Request - bad url');
  });

  it('names the error class and HTTP status of an API error and appends its response body', () => {
    const error = Object.assign(new Error('Bad Request - invalid entity (Trace ID: abc)'), {
      name: 'ForgeTeamWorkGraphAPIError',
      status: 400,
      responseBody: { errors: [{ key: 'atlassian:deployment.environment.type', message: 'must be one of' }] },
    });

    expect(describeGraphFailure(error)).toBe(
      'ForgeTeamWorkGraphAPIError (HTTP 400): Bad Request - invalid entity (Trace ID: abc) {"errors":[{"key":"atlassian:deployment.environment.type","message":"must be one of"}]}',
    );
  });

  it('adds the cause of a network error, which the SDK keeps in details', () => {
    const error = Object.assign(new Error('Network request failed'), { name: 'ForgeTeamWorkGraphNetworkError', details: { cause: 'fetch failed: ECONNRESET' } });

    expect(describeGraphFailure(error)).toBe('ForgeTeamWorkGraphNetworkError: Network request failed (cause: fetch failed: ECONNRESET)');
  });

  it('reads the status from a nested response', () => {
    const error = Object.assign(new Error('Request failed'), { response: { status: 502 } });

    expect(describeGraphFailure(error)).toBe('Error (HTTP 502): Request failed');
  });

  it('describes a response-like object that is not an Error', () => {
    expect(describeGraphFailure({ status: 429, statusText: 'Too Many Requests', body: 'slow down' })).toBe('HTTP 429 Too Many Requests: slow down');
  });

  it('serialises an unknown object instead of printing [object Object]', () => {
    expect(describeGraphFailure({ code: 'E_WEIRD' })).toBe('{"code":"E_WEIRD"}');
  });

  it('handles undefined', () => {
    expect(describeGraphFailure(undefined)).toBe('unknown error');
  });

  it('redacts bearer tokens, JWTs and token-like fields', () => {
    const text = describeGraphFailure(
      'Unauthorized: Authorization: Bearer abc.def-123 sent with {"access_token":"s3cr3t","client_secret":"xyz"} token=t0k3n eyJhbGciOi.eyJzdWIiOi.sig',
    );

    expect(text).not.toMatch(/abc\.def-123|s3cr3t|xyz|t0k3n|eyJhbGciOi/);
    expect(text).toBe('Unauthorized: Authorization: Bearer [redacted] sent with {"access_token":"[redacted]","client_secret":"[redacted]"} token=[redacted] [redacted]');
  });

  it('truncates long messages to 300 characters', () => {
    const text = describeGraphFailure(new Error('x'.repeat(1000)));

    expect(text).toHaveLength(300);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('FakeGraph', () => {
  it('records deletes per object type', async () => {
    const graph = new FakeGraph();

    await graph.deleteObjects('conn-1', 'atlassian:deployment', ['CHG-1']);

    expect(graph.deletes).toEqual([{ connectionId: 'conn-1', objectType: 'atlassian:deployment', ids: ['CHG-1'] }]);
  });
});
