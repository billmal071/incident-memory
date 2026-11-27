import { describe, expect, it } from 'vitest';
import { SEED_RUNBOOKS, seedChanges, seedIncidents, simulatedIncident } from './index.ts';

const NOW = '2026-06-01T12:00:00.000Z';
const minutesAgo = (iso: string) => (Date.parse(NOW) - Date.parse(iso)) / 60_000;

describe('seed data', () => {
  const incidents = seedIncidents(NOW);
  const changes = seedChanges(NOW);

  it('has 12 resolved incidents with root cause and resolution in comments', () => {
    expect(incidents).toHaveLength(12);
    for (const i of incidents) {
      expect(i.resolvedAt).not.toBeNull();
      expect(i.comments.some((c) => /root cause/i.test(c.body))).toBe(true);
      expect(i.comments.some((c) => /resol/i.test(c.body))).toBe(true);
    }
  });

  it('contains the repeat patterns: 3 cert expiry, 2 DB connection exhaustion, 3 bad deploys', () => {
    const byPattern = (tag: string) => incidents.filter((i) => PATTERN[i.issueKey] === tag).length;
    expect(byPattern('cert')).toBe(3);
    expect(byPattern('db-conn')).toBe(2);
    expect(byPattern('bad-deploy')).toBe(3);
  });

  it('has 5 runbooks and every runbook an incident links to exists', () => {
    expect(SEED_RUNBOOKS).toHaveLength(5);
    const ids = new Set(SEED_RUNBOOKS.map((r) => r.pageId));
    for (const i of incidents) for (const id of i.runbookIds) expect(ids.has(id)).toBe(true);
  });

  it('has 10 changes across 3 services, all in the past relative to now', () => {
    expect(changes).toHaveLength(10);
    expect(new Set(changes.map((c) => c.service)).size).toBe(3);
    for (const c of changes) expect(minutesAgo(c.at)).toBeGreaterThan(0);
  });

  it('lands the checkout deploy 20 minutes before the simulated incident', () => {
    const sim = simulatedIncident(NOW);
    expect(sim.summary).toBe('Checkout API 5xx spike after release');
    const deploy = changes.find((c) => c.id === SIMULATED_SUSPECT)!;
    expect(deploy.service).toBe(sim.service);
    expect(deploy.type).toBe('deploy');
    expect((Date.parse(sim.startedAt) - Date.parse(deploy.at)) / 60_000).toBe(20);
  });

  it('uses unique ids', () => {
    expect(new Set(incidents.map((i) => i.issueKey)).size).toBe(incidents.length);
    expect(new Set(changes.map((c) => c.id)).size).toBe(changes.length);
  });
});

const SIMULATED_SUSPECT = 'CHG-301';
const PATTERN: Record<string, string> = {
  'INC-101': 'cert',
  'INC-105': 'cert',
  'INC-110': 'cert',
  'INC-103': 'db-conn',
  'INC-108': 'db-conn',
  'INC-102': 'bad-deploy',
  'INC-106': 'bad-deploy',
  'INC-111': 'bad-deploy',
};
