import { describe, expect, it, vi } from 'vitest';
import { fakeProduct, type Responder } from './fakes';

const product = vi.hoisted(() => ({ fake: null as unknown }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const asUser = () => ({ requestConfluence: (product.fake as ReturnType<typeof fakeProduct>).request });
  return { ...actual, default: { ...actual.default, asUser }, asUser };
});

const { ForgeConfluence } = await import('./confluence');

function useResponder(respond: Responder) {
  product.fake = fakeProduct(respond);
  return product.fake as ReturnType<typeof fakeProduct>;
}

const page = (id: string, title: string) => ({
  id,
  title,
  body: { storage: { value: '<p>Use when clients report handshake failures.</p><ol><li>Renew the cert</li></ol>' } },
  metadata: { labels: { results: [{ name: 'runbook' }, { name: 'tls' }] } },
  _links: { webui: `/spaces/OPS/pages/${id}` },
});

describe('ForgeConfluence.searchRunbooks', () => {
  it('searches pages by label with CQL and maps them to runbook records with text bodies and links', async () => {
    const fake = useResponder(() => ({ status: 200, body: { results: [page('98765', 'Expired certificate replacement')], _links: { base: 'https://site.example/wiki' } } }));
    const runbooks = await new ForgeConfluence().searchRunbooks({ label: 'runbook' });
    expect(fake.requests[0]!.path).toBe(
      `/wiki/rest/api/content/search?cql=${encodeURIComponent('type = page AND label = "runbook"')}&expand=body.storage%2Cmetadata.labels&limit=50`,
    );
    expect(runbooks).toEqual([
      {
        pageId: '98765',
        title: 'Expired certificate replacement',
        labels: ['runbook', 'tls'],
        body: 'Use when clients report handshake failures.\nRenew the cert',
        url: 'https://site.example/wiki/spaces/OPS/pages/98765',
      },
    ]);
  });

  it('returns an empty list when no page carries the label', async () => {
    useResponder(() => ({ status: 200, body: { results: [], _links: { base: 'https://site.example/wiki' } } }));
    expect(await new ForgeConfluence().searchRunbooks({ label: 'runbook' })).toEqual([]);
  });

  it('refuses labels with characters outside Confluence label syntax', async () => {
    const fake = useResponder(() => ({ status: 200, body: { results: [] } }));
    await expect(new ForgeConfluence().searchRunbooks({ label: 'x" OR space = "HR' })).rejects.toThrow('not a Confluence label');
    expect(fake.requests).toEqual([]);
  });

  it('throws with the status when Confluence rejects the search', async () => {
    useResponder(() => ({ status: 401, body: { message: 'Unauthorized' } }));
    await expect(new ForgeConfluence().searchRunbooks({ label: 'runbook' })).rejects.toThrow('Confluence search failed: 401 Unauthorized');
  });
});

describe('ForgeConfluence.getRunbook', () => {
  it('reads one page by id with the v2 API, including its storage body and labels', async () => {
    const fake = useResponder(() => ({
      status: 200,
      body: {
        id: '98765',
        title: 'Expired certificate replacement',
        body: { storage: { representation: 'storage', value: '<p>Use when clients report handshake failures.</p>' } },
        labels: { results: [{ id: '1', name: 'runbook', prefix: 'global' }, { id: '2', name: 'tls', prefix: 'global' }] },
        _links: { webui: '/spaces/OPS/pages/98765', base: 'https://site.example/wiki' },
      },
    }));
    const runbook = await new ForgeConfluence().getRunbook('98765');
    expect(fake.requests[0]!.path).toBe('/wiki/api/v2/pages/98765?body-format=storage&include-labels=true');
    expect(runbook).toEqual({
      pageId: '98765',
      title: 'Expired certificate replacement',
      labels: ['runbook', 'tls'],
      body: 'Use when clients report handshake failures.',
      url: 'https://site.example/wiki/spaces/OPS/pages/98765',
    });
  });

  it('returns null for a missing page and refuses non-numeric ids', async () => {
    const fake = useResponder(() => ({ status: 404, body: {} }));
    expect(await new ForgeConfluence().getRunbook('1')).toBeNull();
    await expect(new ForgeConfluence().getRunbook('RB-1')).rejects.toThrow('not a Confluence page id');
    expect(fake.requests).toHaveLength(1);
  });
});
