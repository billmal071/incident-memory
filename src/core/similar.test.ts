import { describe, expect, it } from 'vitest';
import { findSimilarIncidents } from './similar.ts';
import type { IncidentRecord } from './types.ts';

const NOW = '2026-06-01T00:00:00.000Z';

function past(key: string, overrides: Partial<IncidentRecord> = {}): IncidentRecord {
  return {
    issueKey: key,
    summary: '',
    description: '',
    service: 'search-service',
    createdAt: '2026-05-01T00:00:00.000Z',
    resolvedAt: '2026-05-01T02:00:00.000Z',
    comments: [],
    runbookIds: [],
    changeIds: [],
    ...overrides,
  };
}

const query = {
  issueKey: 'INC-NEW',
  summary: 'TLS handshake failing on gateway',
  description: 'Clients get certificate errors',
  service: 'auth-gateway',
};

describe('findSimilarIncidents', () => {
  it('ranks an incident about expired certificates above an unrelated one', () => {
    const results = findSimilarIncidents(
      query,
      [
        past('INC-QUEUE', { summary: 'Queue backlog on gateway workers' }),
        past('INC-CERT', { summary: 'SSL certificate expired', comments: [{ id: 'c', author: 'a', createdAt: NOW, body: 'handshake failed' }] }),
      ],
      { now: NOW },
    );
    expect(results[0]!.key).toBe('INC-CERT');
  });

  it('does not count words that only name a service as text matches', () => {
    const results = findSimilarIncidents(
      { summary: 'Payment page shows a browser warning', description: '', service: 'checkout-api' },
      [past('INC-PAY', { summary: 'Payment timeouts', service: 'payments-service' }), past('INC-WARN', { summary: 'Browser warning shown' })],
      { now: NOW },
    );
    expect(results.map((r) => r.key)).toEqual(['INC-WARN']);
  });

  it('does not count incident chatter such as customers, errors and reports as text matches', () => {
    const results = findSimilarIncidents(
      { summary: 'Customers report errors on login', description: 'Request rate normal', service: 'search-service' },
      [past('INC-CHATTER', { summary: 'Customers report errors; request rate up' }), past('INC-LOGIN', { summary: 'Login broken' })],
      { now: NOW },
    );
    expect(results.map((r) => r.key)).toEqual(['INC-LOGIN']);
  });

  it('prefers the same service when text relevance is equal', () => {
    const results = findSimilarIncidents(
      query,
      [past('INC-OTHER', { summary: 'TLS handshake failing' }), past('INC-SAME', { summary: 'TLS handshake failing', service: 'auth-gateway' })],
      { now: NOW },
    );
    expect(results.map((r) => r.key)).toEqual(['INC-SAME', 'INC-OTHER']);
  });

  it('prefers the more recently resolved incident when everything else is equal', () => {
    const results = findSimilarIncidents(
      query,
      [
        past('INC-OLD', { summary: 'TLS handshake failing', resolvedAt: '2025-01-01T00:00:00.000Z' }),
        past('INC-RECENT', { summary: 'TLS handshake failing', resolvedAt: '2026-05-30T00:00:00.000Z' }),
      ],
      { now: NOW },
    );
    expect(results.map((r) => r.key)).toEqual(['INC-RECENT', 'INC-OLD']);
  });

  it('leaves out candidates with no shared terms, and the query incident itself', () => {
    const results = findSimilarIncidents(
      query,
      [past('INC-NEW', { summary: 'TLS handshake failing' }), past('INC-DNS', { summary: 'Hostnames not resolving', service: 'auth-gateway' })],
      { now: NOW },
    );
    expect(results).toEqual([]);
  });

  it('explains the match with shared terms, service and age', () => {
    const [top] = findSimilarIncidents(
      query,
      [past('INC-CERT', { summary: 'Expired TLS certificate', service: 'auth-gateway', resolvedAt: '2026-05-21T00:00:00.000Z' })],
      { now: NOW },
    );
    expect(top!.why).toBe('shared terms: cert; same service auth-gateway; resolved 11 days ago');
  });

  it('matches on comment text without counting the extracted root cause twice', () => {
    const comment = { id: 'c', author: 'a', createdAt: NOW, body: 'Root cause: TLS certificate expired' };
    const results = findSimilarIncidents(
      query,
      [
        past('INC-A', { comments: [comment], rootCause: 'TLS certificate expired' }),
        past('INC-B', { comments: [comment] }),
      ],
      { now: NOW },
    );
    expect(results[0]!.score).toBe(results[1]!.score);
  });

  it('returns at most `limit` results with scores between 0 and 1, highest first', () => {
    const candidates = ['A', 'B', 'C', 'D'].map((k) => past(`INC-${k}`, { summary: `TLS handshake ${k}` }));
    const results = findSimilarIncidents(query, candidates, { now: NOW, limit: 3 });
    expect(results).toHaveLength(3);
    for (const r of results) expect(r.score).toBeGreaterThan(0);
    for (const r of results) expect(r.score).toBeLessThanOrEqual(1);
    expect([...results].sort((a, b) => b.score - a.score)).toEqual(results);
  });
});
