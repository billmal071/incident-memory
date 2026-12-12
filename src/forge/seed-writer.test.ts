import { describe, expect, it, vi } from 'vitest';
import { fakeProduct, type RecordedRequest, type Responder } from './fakes';

const product = vi.hoisted(() => ({ fake: null as unknown }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const asUser = () => ({ requestConfluence: (product.fake as ReturnType<typeof fakeProduct>).request });
  return { ...actual, default: { ...actual.default, asUser }, asUser };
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

  it('treats an already deleted page as done and fails on other errors', async () => {
    useResponder(confluence({ remove: 404 }));
    await expect(new ForgeSeedWriter().deletePage('500')).resolves.toBeUndefined();
    useResponder(confluence({ remove: 403 }));
    await expect(new ForgeSeedWriter().deletePage('500')).rejects.toThrow('Confluence delete page failed: 403');
  });
});
