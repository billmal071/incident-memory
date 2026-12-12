import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeKvs, fakeProduct, type RecordedRequest, type Responder } from './fakes';

const product = vi.hoisted(() => ({ fake: null as unknown, kvs: null as unknown }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const request = (...args: Parameters<ReturnType<typeof fakeProduct>['request']>) => (product.fake as ReturnType<typeof fakeProduct>).request(...args);
  const asUser = () => ({ requestConfluence: request, requestJira: request });
  return { ...actual, default: { ...actual.default, asUser }, asUser };
});

vi.mock('@forge/kvs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/kvs')>();
  const proxy = new Proxy({}, { get: (_t, prop) => (product.kvs as Record<string | symbol, unknown>)[prop] });
  return { ...actual, kvs: proxy, default: proxy };
});

const { ForgeSeedWriter } = await import('./seed-writer');

function useResponder(respond: Responder) {
  product.fake = fakeProduct(respond);
  return product.fake as ReturnType<typeof fakeProduct>;
}

const draft = { title: '[Demo] Cache flush', labels: ['runbook', 'cache'], body: 'Flush a & b\nCheck <hit rate>' };

function confluence(overrides: { spaces?: unknown[]; label?: number; create?: number; remove?: number } = {}): Responder {
  let nextId = 500;
  return (r: RecordedRequest) => {
    if (r.method === 'GET' && r.path.startsWith('/wiki/api/v2/spaces?')) return { status: 200, body: { results: overrides.spaces ?? [{ id: '42', key: 'OPS' }] } };
    if (r.method === 'POST' && r.path === '/wiki/api/v2/pages') return { status: overrides.create ?? 200, body: { id: String(nextId++) } };
    if (r.method === 'POST' && /^\/wiki\/rest\/api\/content\/\d+\/label$/.test(r.path)) return { status: overrides.label ?? 200, body: { results: [] } };
    if (r.method === 'DELETE' && /^\/wiki\/api\/v2\/pages\/\d+$/.test(r.path)) return { status: overrides.remove ?? 204, body: {} };
    return { status: 410, body: { message: 'This deprecated endpoint has been removed' } };
  };
}

describe('ForgeSeedWriter.createPage', () => {
  it('creates the page with the v2 API in the space resolved from its key, then adds its labels', async () => {
    const fake = useResponder(confluence());
    const id = await new ForgeSeedWriter().createPage('OPS', draft);
    expect(id).toBe('500');
    expect(fake.requests).toEqual([
      { path: '/wiki/api/v2/spaces?keys=OPS', method: 'GET', body: undefined },
      {
        path: '/wiki/api/v2/pages',
        method: 'POST',
        body: { spaceId: '42', status: 'current', title: '[Demo] Cache flush', body: { representation: 'storage', value: '<p>Flush a &amp; b</p><p>Check &lt;hit rate&gt;</p>' } },
      },
      { path: '/wiki/rest/api/content/500/label', method: 'POST', body: [{ prefix: 'global', name: 'runbook' }, { prefix: 'global', name: 'cache' }] },
    ]);
  });

  it('looks the space up once per writer, however many pages it creates', async () => {
    const fake = useResponder(confluence());
    const writer = new ForgeSeedWriter();
    await writer.createPage('OPS', draft);
    await writer.createPage('OPS', { ...draft, title: 'Second' });
    expect(fake.requests.filter((r) => r.path.startsWith('/wiki/api/v2/spaces')).length).toBe(1);
  });

  it('fails with a clear error and creates nothing when the space key matches no space', async () => {
    const fake = useResponder(confluence({ spaces: [] }));
    await expect(new ForgeSeedWriter().createPage('NOPE', draft)).rejects.toThrow('Confluence space "NOPE" was not found');
    expect(fake.requests.map((r) => r.method)).toEqual(['GET']);
  });

  it('does not create the page in a space whose key differs from the one asked for', async () => {
    const fake = useResponder(confluence({ spaces: [{ id: '7', key: 'OPSX' }] }));
    await expect(new ForgeSeedWriter().createPage('OPS', draft)).rejects.toThrow('Confluence space "OPS" was not found');
    expect(fake.requests.map((r) => r.method)).toEqual(['GET']);
  });

  it('makes no label request for a draft without labels', async () => {
    const fake = useResponder(confluence({ label: 400 }));
    expect(await new ForgeSeedWriter().createPage('OPS', { ...draft, labels: [] })).toBe('500');
    expect(fake.requests.map((r) => r.path)).toEqual(['/wiki/api/v2/spaces?keys=OPS', '/wiki/api/v2/pages']);
  });

  it('refuses an invalid space key before calling Confluence', async () => {
    const fake = useResponder(confluence());
    await expect(new ForgeSeedWriter().createPage('a b', draft)).rejects.toThrow('Invalid space key');
    expect(fake.requests).toEqual([]);
  });

  it('deletes the new page and fails when its labels cannot be added', async () => {
    const fake = useResponder(confluence({ label: 403 }));
    await expect(new ForgeSeedWriter().createPage('OPS', draft)).rejects.toThrow('Confluence add labels failed: 403');
    expect(fake.requests.at(-1)).toEqual({ path: '/wiki/api/v2/pages/500', method: 'DELETE', body: undefined });
  });

  it('surfaces the status when Confluence rejects the page create', async () => {
    useResponder(confluence({ create: 400 }));
    await expect(new ForgeSeedWriter().createPage('OPS', draft)).rejects.toThrow('Confluence create page failed: 400');
  });
});

describe('ForgeSeedWriter.deletePage', () => {
  it('deletes with the v2 API', async () => {
    const fake = useResponder(confluence());
    await new ForgeSeedWriter().deletePage('500');
    expect(fake.requests).toEqual([{ path: '/wiki/api/v2/pages/500', method: 'DELETE', body: undefined }]);
  });

  it('reports a deleted page as deleted', async () => {
    useResponder(confluence());
    expect(await new ForgeSeedWriter().deletePage('500')).toBe(true);
  });

  it('treats an already deleted page as not deleted by this call and fails on other errors', async () => {
    useResponder(confluence({ remove: 404 }));
    expect(await new ForgeSeedWriter().deletePage('500')).toBe(false);
    useResponder(confluence({ remove: 403 }));
    await expect(new ForgeSeedWriter().deletePage('500')).rejects.toThrow('Confluence delete page failed: 403');
  });
});

const issueDraft = { seedId: 'INC-101', summary: 'Checkout slow', description: 'd', service: 'checkout-api', comments: ['Root cause: x'], resolved: false, labels: ['im-demo', 'seed-inc-101'] };

function jira(overrides: { remove?: number; get?: number } = {}): Responder {
  return (r: RecordedRequest) => {
    if (r.method === 'GET' && r.path === '/rest/api/3/project/KAN') return { status: 200, body: { issueTypes: [{ id: '1', name: 'Task' }] } };
    if (r.method === 'POST' && r.path === '/rest/api/3/issue') return { status: 201, body: { key: 'KAN-7' } };
    if (r.method === 'POST' && r.path === '/rest/api/3/issue/KAN-7/comment') return { status: 201, body: {} };
    if (r.method === 'PUT' && r.path === '/rest/api/3/issue/KAN-7') return { status: 204, body: {} };
    if (r.method === 'DELETE' && r.path.startsWith('/rest/api/3/issue/KAN-7')) return { status: overrides.remove ?? 204, body: {} };
    if (r.method === 'GET' && r.path.startsWith('/rest/api/3/issue/KAN-7')) return { status: overrides.get ?? 200, body: { key: 'KAN-7' } };
    throw new Error(`unexpected ${r.method} ${r.path}`);
  };
}

describe('ForgeSeedWriter issues', () => {
  beforeEach(() => {
    product.kvs = new FakeKvs();
  });

  it('reports the new key as soon as Jira has created the issue, before adding its comments', async () => {
    const fake = useResponder(jira());
    const seenAt: string[] = [];
    const key = await new ForgeSeedWriter().createIssue('KAN', issueDraft, async (created) => {
      seenAt.push(`${created} after ${fake.requests.map((r) => r.method).join(',')}`);
    });
    expect(key).toBe('KAN-7');
    expect(seenAt).toEqual(['KAN-7 after GET,POST']);
  });

  it('reports whether a delete removed the issue', async () => {
    useResponder(jira());
    expect(await new ForgeSeedWriter().deleteIssue('KAN-7')).toBe(true);
    useResponder(jira({ remove: 404 }));
    expect(await new ForgeSeedWriter().deleteIssue('KAN-7')).toBe(false);
  });

  it('checks that an issue exists by reading it directly', async () => {
    const fake = useResponder(jira());
    expect(await new ForgeSeedWriter().issueExists('KAN-7')).toBe(true);
    expect(fake.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /rest/api/3/issue/KAN-7?fields=summary']);
    useResponder(jira({ get: 404 }));
    expect(await new ForgeSeedWriter().issueExists('KAN-7')).toBe(false);
    useResponder(jira({ get: 500 }));
    await expect(new ForgeSeedWriter().issueExists('KAN-7')).rejects.toThrow('500');
  });

  it('stores created issues per project in KVS and forgets them one by one', async () => {
    const kvs = product.kvs as FakeKvs;
    const writer = new ForgeSeedWriter();
    await writer.rememberIssue('KAN', 'INC-101', { key: 'KAN-7', createdAt: '2026-12-12T09:00:00.000Z' });
    await writer.rememberIssue('KAN', 'live', { key: 'KAN-8', createdAt: '2026-12-12T09:00:01.000Z' });
    await writer.rememberIssue('KANX', 'live', { key: 'KANX-1', createdAt: '2026-12-12T09:00:02.000Z' });
    expect([...kvs.values.keys()].sort()).toEqual(['seed:created:KAN:INC-101', 'seed:created:KAN:live', 'seed:created:KANX:live']);
    expect(await writer.rememberedIssues('KAN')).toEqual(
      new Map([
        ['INC-101', { key: 'KAN-7', createdAt: '2026-12-12T09:00:00.000Z' }],
        ['live', { key: 'KAN-8', createdAt: '2026-12-12T09:00:01.000Z' }],
      ]),
    );
    await writer.forgetIssue('KAN', 'live');
    expect([...kvs.values.keys()].sort()).toEqual(['seed:created:KAN:INC-101', 'seed:created:KANX:live']);
  });
});
