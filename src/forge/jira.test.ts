import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adfDoc, fakeProduct, type Responder } from './fakes';

const product = vi.hoisted(() => ({ respond: (() => ({ status: 500, body: {} })) as Responder, fake: null as unknown }));

vi.mock('@forge/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/api')>();
  const asUser = () => ({ requestJira: (product.fake as ReturnType<typeof fakeProduct>).request });
  return { ...actual, default: { ...actual.default, asUser }, asUser };
});

const { ForgeJira, INCIDENT_JQL } = await import('./jira');

function useResponder(respond: Responder) {
  product.fake = fakeProduct(respond);
  return product.fake as ReturnType<typeof fakeProduct>;
}

const issue = (key: string, overrides: Record<string, unknown> = {}) => ({
  id: '10001',
  key,
  fields: {
    summary: `Checkout 5xx ${key}`,
    description: adfDoc('Errors after the 3.8.0 release'),
    created: '2026-05-01T10:00:00.000+0000',
    resolutiondate: '2026-05-01T11:30:00.000+0000',
    labels: ['incident', 'service-checkout-api'],
    components: [],
    comment: {
      comments: [
        { id: 'c1', author: { displayName: 'On Call' }, created: '2026-05-01T10:05:00.000+0000', body: adfDoc('Paged at 10:05') },
        { id: 'c2', author: { displayName: 'On Call' }, created: '2026-05-01T11:30:00.000+0000', body: adfDoc('Root cause: null pointer in promo codes') },
        { id: 'c3', author: { displayName: 'On Call' }, created: '2026-05-01T11:31:00.000+0000', body: adfDoc('Resolution: rolled back to 3.7.2') },
      ],
    },
    ...overrides,
  },
});

describe('ForgeJira.searchIncidents', () => {
  beforeEach(() => useResponder(() => ({ status: 200, body: { issues: [issue('INC-1')], isLast: true } })));

  it('posts the incident JQL to the enhanced search endpoint, restricted to done issues when asked', async () => {
    const fake = useResponder(() => ({ status: 200, body: { issues: [], isLast: true } }));
    await new ForgeJira().searchIncidents({ resolvedOnly: true, maxResults: 20 });
    expect(fake.requests).toEqual([
      {
        path: '/rest/api/3/search/jql',
        method: 'POST',
        body: {
          jql: `(${INCIDENT_JQL}) AND statusCategory = Done ORDER BY created DESC`,
          maxResults: 20,
          fields: ['summary', 'description', 'created', 'resolutiondate', 'labels', 'components', 'comment'],
        },
      },
    ]);
  });

  it('maps an issue to an incident record with text comments, service label and extracted cause and resolution', async () => {
    const [record] = await new ForgeJira().searchIncidents({ resolvedOnly: true });
    expect(record).toEqual({
      issueKey: 'INC-1',
      summary: 'Checkout 5xx INC-1',
      description: 'Errors after the 3.8.0 release',
      service: 'checkout-api',
      createdAt: '2026-05-01T10:00:00.000Z',
      resolvedAt: '2026-05-01T11:30:00.000Z',
      comments: [
        { id: 'c1', author: 'On Call', createdAt: '2026-05-01T10:05:00.000Z', body: 'Paged at 10:05' },
        { id: 'c2', author: 'On Call', createdAt: '2026-05-01T11:30:00.000Z', body: 'Root cause: null pointer in promo codes' },
        { id: 'c3', author: 'On Call', createdAt: '2026-05-01T11:31:00.000Z', body: 'Resolution: rolled back to 3.7.2' },
      ],
      rootCause: 'null pointer in promo codes',
      resolution: 'rolled back to 3.7.2',
      runbookIds: [],
      changeIds: [],
    });
  });

  it('falls back to the first component for the service, and to an empty service and null resolution', async () => {
    useResponder(() => ({
      status: 200,
      body: { issues: [issue('INC-2', { labels: ['incident'], components: [{ name: 'payments-service' }], resolutiondate: null, comment: undefined, description: null })], isLast: true },
    }));
    const [record] = await new ForgeJira().searchIncidents({});
    expect(record).toMatchObject({ service: 'payments-service', resolvedAt: null, comments: [], description: '' });
    expect(record!.rootCause).toBeUndefined();
  });

  it('follows nextPageToken until the last page or the requested maximum', async () => {
    const fake = useResponder((r) => {
      const token = (r.body as { nextPageToken?: string }).nextPageToken;
      return token
        ? { status: 200, body: { issues: [issue('INC-2')], isLast: true } }
        : { status: 200, body: { issues: [issue('INC-1')], nextPageToken: 'p2', isLast: false } };
    });
    const records = await new ForgeJira().searchIncidents({});
    expect(records.map((r) => r.issueKey)).toEqual(['INC-1', 'INC-2']);
    expect((fake.requests[1]!.body as { nextPageToken: string }).nextPageToken).toBe('p2');
  });

  it('throws with the status when Jira rejects the search', async () => {
    useResponder(() => ({ status: 400, body: { errorMessages: ['bad jql'] } }));
    await expect(new ForgeJira().searchIncidents({})).rejects.toThrow('Jira search failed: 400 bad jql');
  });
});

describe('ForgeJira.getIncident', () => {
  it('reads one issue with the same fields', async () => {
    const fake = useResponder(() => ({ status: 200, body: issue('INC-7') }));
    const record = await new ForgeJira().getIncident('INC-7');
    expect(fake.requests[0]!.path).toBe('/rest/api/3/issue/INC-7?fields=summary%2Cdescription%2Ccreated%2Cresolutiondate%2Clabels%2Ccomponents%2Ccomment');
    expect(record!.issueKey).toBe('INC-7');
  });

  it('returns null when the issue does not exist or the user cannot see it', async () => {
    useResponder(() => ({ status: 404, body: {} }));
    expect(await new ForgeJira().getIncident('INC-404')).toBeNull();
  });

  it('refuses keys that are not Jira issue keys', async () => {
    const fake = useResponder(() => ({ status: 200, body: issue('INC-7') }));
    await expect(new ForgeJira().getIncident('../../admin')).rejects.toThrow('not a Jira issue key');
    expect(fake.requests).toEqual([]);
  });
});

describe('ForgeJira.getComments', () => {
  it('reads comments as plain text', async () => {
    const fake = useResponder(() => ({
      status: 200,
      body: { comments: [{ id: '9', author: { displayName: 'Sam' }, created: '2026-05-01T10:00:00.000+0000', body: adfDoc('Looking') }] },
    }));
    expect(await new ForgeJira().getComments('INC-1')).toEqual([{ id: '9', author: 'Sam', createdAt: '2026-05-01T10:00:00.000Z', body: 'Looking' }]);
    expect(fake.requests[0]!.path).toBe('/rest/api/3/issue/INC-1/comment?orderBy=created&maxResults=100');
  });

  it('throws when Jira returns an error', async () => {
    useResponder(() => ({ status: 403, body: { errorMessages: ['no permission'] } }));
    await expect(new ForgeJira().getComments('INC-1')).rejects.toThrow('Jira comments failed: 403 no permission');
  });
});
