import { describe, expect, it } from 'vitest';
import { FakeChanges, FakeConfluence, FakeJira, FakeStore, type Ports } from '../core/ports';
import { SEED_RUNBOOKS, seedChanges, seedIncidents } from '../core/seed/index';
import type { IncidentRecord } from '../core/types';
import { makeHandlers } from './handlers';

const NOW = '2026-06-01T12:00:00.000Z';

const live: IncidentRecord = {
  issueKey: 'OPS-9',
  summary: 'Checkout API 5xx spike after release',
  description: 'Checkout error rate jumped to 25% a few minutes ago.',
  service: 'checkout-api',
  createdAt: NOW,
  resolvedAt: null,
  comments: [{ id: 'c1', author: 'oncall', createdAt: NOW, body: 'Looking at the 3.8.0 deploy' }],
  runbookIds: [],
  changeIds: [],
};

function ports(overrides: Partial<Ports> = {}): Ports & { store: FakeStore } {
  return {
    jira: new FakeJira([live, ...seedIncidents(NOW)]),
    confluence: new FakeConfluence(SEED_RUNBOOKS),
    changes: new FakeChanges(seedChanges(NOW)),
    store: new FakeStore(),
    ...overrides,
  } as Ports & { store: FakeStore };
}

const handlers = (p: Ports = ports()) => makeHandlers(() => p, () => Date.parse(NOW));
const fromIssue = (inputs: Record<string, unknown> = {}) => ({ ...inputs, context: { cloudId: 'c', jira: { issueKey: 'OPS-9' } } });
const failingJira = (): Ports['jira'] => ({
  searchIncidents: async () => {
    throw new Error('Jira search failed: 503');
  },
  getIncident: async () => {
    throw new Error('Jira issue failed: 503');
  },
  getComments: async () => {
    throw new Error('Jira comments failed: 503');
  },
});

describe('findSimilarIncidents action', () => {
  it('ranks resolved incidents against the issue in the payload context, with cause and resolution', async () => {
    const result = await handlers().findSimilarIncidents(fromIssue());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.issueKey).toBe('OPS-9');
    expect(result.similar.map((s) => s.key).slice(0, 3).sort()).toEqual(['INC-102', 'INC-106', 'INC-111']);
    expect(result.similar[0]).toMatchObject({ summary: expect.any(String), rootCause: expect.any(String), why: expect.stringMatching(/shared terms/) });
  });

  it('uses the context issue, not an issueKey input, when both are present', async () => {
    const result = await handlers().findSimilarIncidents(fromIssue({ issueKey: 'INC-101' }));
    expect(result.ok && result.issueKey).toBe('OPS-9');
  });

  it('accepts a described incident when there is no issue context', async () => {
    const result = await handlers().findSimilarIncidents({ text: 'Partners see certificate expired errors on the TLS handshake', service: 'auth-gateway' });
    expect(result.ok && result.issueKey).toBe('described-incident');
    expect(['INC-101', 'INC-105', 'INC-110']).toContain(result.ok && result.similar[0]!.key);
  });

  it('clamps the limit input to between 1 and 10', async () => {
    const big = await handlers().findSimilarIncidents(fromIssue({ limit: 500 }));
    const tiny = await handlers().findSimilarIncidents(fromIssue({ limit: '0' }));
    expect(big.ok && big.similar.length).toBeLessThanOrEqual(10);
    expect(tiny.ok && tiny.similar.length).toBe(1);
  });

  it('says plainly when nothing similar is found', async () => {
    const result = await handlers(ports({ jira: new FakeJira([live]) })).findSimilarIncidents(fromIssue());
    expect(result).toEqual({ ok: true, issueKey: 'OPS-9', similar: [], message: 'No similar resolved incidents found. Say so and do not guess.' });
  });

  it('reports a missing or hidden issue without searching', async () => {
    const result = await handlers().findSimilarIncidents({ issueKey: 'OPS-404' });
    expect(result).toEqual({ ok: false, error: 'Issue OPS-404 was not found, or you do not have permission to see it.' });
  });

  it('asks for input when there is neither an issue nor a description', async () => {
    expect(await handlers().findSimilarIncidents({})).toEqual({ ok: false, error: 'Open an incident issue, give an issue key, or describe the incident.' });
  });

  it('returns the error as data when Jira fails', async () => {
    const result = await handlers(ports({ jira: failingJira() })).findSimilarIncidents({ text: 'checkout down' });
    expect(result).toEqual({ ok: false, error: 'find-similar-incidents failed: Jira search failed: 503' });
  });
});

describe('findRunbooks action', () => {
  it('returns the best matching runbooks for the context issue', async () => {
    const result = await handlers().findRunbooks(fromIssue());
    expect(result.ok && result.runbooks[0]).toMatchObject({ pageId: 'RB-203', title: 'Bad deploy rollback' });
  });

  it('says plainly when no runbook matches', async () => {
    const result = await handlers(ports({ confluence: new FakeConfluence([]) })).findRunbooks(fromIssue());
    expect(result).toEqual({ ok: true, issueKey: 'OPS-9', runbooks: [], message: 'No runbook labelled "runbook" matches this incident. Say so and do not guess.' });
  });

  it('returns the error as data when Confluence fails', async () => {
    const confluence = {
      searchRunbooks: async () => {
        throw new Error('Confluence search failed: 401');
      },
      getRunbook: async () => null,
    };
    expect(await handlers(ports({ confluence })).findRunbooks(fromIssue())).toEqual({ ok: false, error: 'find-runbooks failed: Confluence search failed: 401' });
  });
});

describe('findRecentChanges action', () => {
  it('lists same-service changes in the window before the incident started, closest first', async () => {
    const result = await handlers().findRecentChanges(fromIssue());
    expect(result.ok && result.changes.map((c) => c.id)).toEqual(['CHG-301', 'CHG-302']);
    expect(result.ok && result.windowMinutes).toBe(240);
  });

  it('says plainly when no change is in the window', async () => {
    const result = await handlers(ports({ changes: new FakeChanges([]) })).findRecentChanges(fromIssue());
    expect(result).toEqual({ ok: true, issueKey: 'OPS-9', service: 'checkout-api', windowMinutes: 240, changes: [], message: 'No changes to checkout-api in the 240 minutes before the incident started. Say so and do not guess.' });
  });

  it('explains that changes need a service when the incident has none', async () => {
    const result = await handlers().findRecentChanges({ text: 'something is slow' });
    expect(result).toMatchObject({ ok: true, changes: [], message: expect.stringMatching(/no service/) });
  });

  it('returns the error as data when storage fails', async () => {
    const changes = {
      query: async () => {
        throw new Error('storage unavailable');
      },
    };
    expect(await handlers(ports({ changes })).findRecentChanges(fromIssue())).toEqual({ ok: false, error: 'find-recent-changes failed: storage unavailable' });
  });
});

describe('investigate action', () => {
  it('returns cited hypotheses with runbook next steps and writes nothing', async () => {
    const p = ports();
    const result = await handlers(p).investigate(fromIssue());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('ok');
    const top = result.hypotheses[0]!;
    expect(top.confidence).toBe('high');
    expect(top.evidence.map((e) => e.citation)).toContain('CHG-301');
    expect(top.nextSteps.length).toBeGreaterThan(0);
    expect(top.nextSteps.every((s) => s.citation.startsWith('RB-'))).toBe(true);
    expect(await p.store.get('investigation:OPS-9')).toBeUndefined();
  });

  it('returns an explicit insufficient-evidence result when nothing can be cited', async () => {
    const p = ports({ jira: new FakeJira([live]), changes: new FakeChanges([]) });
    expect(await handlers(p).investigate(fromIssue())).toMatchObject({ ok: true, status: 'insufficient-evidence', hypotheses: [] });
  });

  it('reports a hidden issue and asks for input', async () => {
    expect(await handlers().investigate({ issueKey: 'SEC-1' })).toEqual({ ok: false, error: 'Issue SEC-1 was not found, or you do not have permission to see it.' });
    expect(await handlers().investigate({})).toMatchObject({ ok: false });
  });

  it('returns the error as data when Jira fails', async () => {
    expect(await handlers(ports({ jira: failingJira() })).investigate(fromIssue())).toEqual({ ok: false, error: 'investigate failed: Jira issue failed: 503' });
  });
});

describe('getInvestigation action', () => {
  it('returns the stored investigation for an issue the user can see', async () => {
    const p = ports();
    await p.store.set('investigation:OPS-9', { issueKey: 'OPS-9', mode: 'retrieval-only' });
    expect(await handlers(p).getInvestigation(fromIssue())).toEqual({ ok: true, found: true, investigation: { issueKey: 'OPS-9', mode: 'retrieval-only' } });
  });

  it('says when no investigation is stored yet', async () => {
    expect(await handlers().getInvestigation(fromIssue())).toEqual({ ok: true, found: false, message: 'No investigation is stored for OPS-9 yet.' });
  });

  it('does not read storage for an issue the user cannot see', async () => {
    const p = ports();
    await p.store.set('investigation:SEC-1', { secret: true });
    expect(await handlers(p).getInvestigation({ issueKey: 'SEC-1' })).toEqual({ ok: false, error: 'Issue SEC-1 was not found, or you do not have permission to see it.' });
  });

  it('needs an issue, not free text', async () => {
    expect(await handlers().getInvestigation({ text: 'checkout' })).toEqual({ ok: false, error: 'Open an incident issue or give an issue key.' });
  });

  it('returns the error as data when Jira fails', async () => {
    expect(await handlers(ports({ jira: failingJira() })).getInvestigation(fromIssue())).toEqual({ ok: false, error: 'get-investigation failed: Jira issue failed: 503' });
  });
});

describe('fetchComments action', () => {
  it('returns the comments of the context issue as text', async () => {
    expect(await handlers().fetchComments(fromIssue())).toEqual({ ok: true, issueKey: 'OPS-9', comments: live.comments });
  });

  it('accepts the legacy issueId input when there is no context', async () => {
    const result = await handlers().fetchComments({ issueId: 'INC-101' });
    expect(result.ok && result.comments).toHaveLength(3);
  });

  it('says plainly when the issue has no comments', async () => {
    const quiet = { ...live, comments: [] };
    const result = await handlers(ports({ jira: new FakeJira([quiet]) })).fetchComments(fromIssue());
    expect(result).toEqual({ ok: true, issueKey: 'OPS-9', comments: [], message: 'OPS-9 has no comments.' });
  });

  it('returns the error as data when Jira fails', async () => {
    expect(await handlers(ports({ jira: failingJira() })).fetchComments(fromIssue())).toEqual({ ok: false, error: 'fetch-comments failed: Jira comments failed: 503' });
  });
});
