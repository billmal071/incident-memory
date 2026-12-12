import { describe, expect, it } from 'vitest';
import type { ChangeRecord } from '../types';
import { DEMO_LABEL, issueDrafts, loadDemo, type LoadReport, type RemoveReport, type SeedBudget, type FoundIssue, type IssueDraft, type PageDraft, pageDrafts, removeDemo, type SeedPorts, validateTarget } from './loader';

const NOW = '2026-11-28T12:00:00.000Z';
const TARGET = { projectKey: 'KAN', spaceKey: 'IMDEMO' };

class FakeSeedPorts implements SeedPorts {
  issues = new Map<string, IssueDraft>();
  pages = new Map<string, PageDraft>();
  changes = new Map<string, ChangeRecord>();
  private n = 1;
  createdAt = '2026-11-28T10:00:00.000Z';

  clock = 0;
  issueMs = 0;
  inFlight = 0;
  maxInFlight = 0;
  startedAt: number[] = [];
  failOn?: string;

  async findDemoIssues(): Promise<FoundIssue[]> {
    return [...this.issues].map(([key, d]) => ({ key, labels: d.labels, summary: d.summary, createdAt: this.createdAt }));
  }
  async createIssue(_p: string, draft: IssueDraft): Promise<string> {
    return this.slow(async () => {
      if (draft.summary === this.failOn) throw new Error(`create failed for ${draft.summary}`);
      const key = `KAN-${(this.n += 1)}`;
      this.issues.set(key, draft);
      return key;
    });
  }
  async deleteIssue(key: string): Promise<void> {
    await this.slow(async () => this.issues.delete(key));
  }
  private async slow<T>(work: () => Promise<T>): Promise<T> {
    this.startedAt.push(this.clock);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setImmediate(resolve));
    this.clock += this.issueMs;
    this.inFlight -= 1;
    return work();
  }
  async findPage(_s: string, title: string): Promise<string | undefined> {
    return [...this.pages].find(([, d]) => d.title === title)?.[0];
  }
  async createPage(_s: string, draft: PageDraft): Promise<string> {
    const id = String(1000 + (this.n += 1));
    this.pages.set(id, draft);
    return id;
  }
  async deletePage(id: string): Promise<void> {
    this.pages.delete(id);
  }
  async saveChanges(changes: ChangeRecord[]): Promise<void> {
    for (const c of changes) this.changes.set(c.id, c);
  }
  async deleteChangesById(ids: string[]): Promise<number> {
    let n = 0;
    for (const id of ids) if (this.changes.delete(id)) n += 1;
    return n;
  }
}

describe('demo data loader', () => {
  it('creates 12 resolved incidents, 1 live incident, the runbook pages and the change records', async () => {
    const ports = new FakeSeedPorts();
    const report = await loadDemo(ports, TARGET, NOW);
    expect(report.issuesCreated).toHaveLength(13);
    expect(ports.issues.size).toBe(13);
    expect(ports.pages.size).toBe(pageDrafts().length);
    expect(report.changesSaved).toBeGreaterThan(0);
    expect(report.liveIssueKey).not.toBeNull();
    const live = ports.issues.get(report.liveIssueKey!)!;
    expect(live.resolved).toBe(false);
    expect(live.labels).toContain('service-checkout-api');
    expect([...ports.issues.values()].filter((d) => d.resolved)).toHaveLength(12);
  });

  it('labels every issue so it can be found and removed, and every history issue carries root cause and resolution comments', () => {
    for (const d of issueDrafts(NOW)) {
      expect(d.labels).toEqual(expect.arrayContaining(['incident', DEMO_LABEL]));
      if (d.resolved) {
        expect(d.comments.some((c) => /^root cause:/i.test(c))).toBe(true);
        expect(d.comments.some((c) => /^resolution:/i.test(c))).toBe(true);
      }
    }
  });

  it('is idempotent: a second load creates nothing and still reports the live issue', async () => {
    const ports = new FakeSeedPorts();
    const first = await loadDemo(ports, TARGET, NOW);
    const second = await loadDemo(ports, TARGET, NOW);
    expect(second.issuesCreated).toEqual([]);
    expect(second.issuesExisting).toBe(13);
    expect(second.pagesCreated).toBe(0);
    expect(second.pagesExisting).toBe(pageDrafts().length);
    expect(second.liveIssueKey).toBe(first.liveIssueKey);
    expect(ports.issues.size).toBe(13);
  });

  it('anchors change times to the live incident and never duplicates change records on reload', async () => {
    const ports = new FakeSeedPorts();
    await loadDemo(ports, TARGET, NOW);
    const countAfterFirst = ports.changes.size;
    await loadDemo(ports, TARGET, '2026-11-28T15:30:00.000Z');
    expect(ports.changes.size).toBe(countAfterFirst);
    const deploy = ports.changes.get('CHG-301')!;
    expect(Date.parse(ports.createdAt) - Date.parse(deploy.at)).toBe(20 * 60_000);
  });

  it('only creates what is missing', async () => {
    const ports = new FakeSeedPorts();
    await loadDemo(ports, TARGET, NOW);
    const [firstKey] = [...ports.issues.keys()];
    ports.issues.delete(firstKey!);
    const report = await loadDemo(ports, TARGET, NOW);
    expect(report.issuesCreated).toHaveLength(1);
  });

  it('removes everything it created', async () => {
    const ports = new FakeSeedPorts();
    await loadDemo(ports, TARGET, NOW);
    const report = await removeDemo(ports, TARGET, NOW);
    expect(report.issuesDeleted).toBe(13);
    expect(report.pagesDeleted).toBe(pageDrafts().length);
    expect(ports.issues.size).toBe(0);
    expect(ports.pages.size).toBe(0);
    expect(ports.changes.size).toBe(0);
  });

  it('never deletes an issue that only carries the im-demo label', async () => {
    const ports = new FakeSeedPorts();
    await loadDemo(ports, TARGET, NOW);
    ports.issues.set('KAN-900', { seedId: 'real', service: 'x', summary: 'Real incident', description: 'x', labels: ['incident', 'im-demo'], comments: [], resolved: true } as IssueDraft);
    const report = await removeDemo(ports, TARGET, NOW);
    expect(report.issuesDeleted).toBe(13);
    expect([...ports.issues.keys()]).toEqual(['KAN-900']);
  });

  it('rejects project and space keys that could alter a query', () => {
    expect(() => validateTarget({ projectKey: 'KAN" OR 1=1', spaceKey: 'IMDEMO' })).toThrow(/Project key/);
    expect(() => validateTarget({ projectKey: 'kan', spaceKey: 'IMDEMO' })).toThrow(/Project key/);
    expect(() => validateTarget({ projectKey: 'KAN', spaceKey: 'A" OR space ~ "' })).toThrow(/Space key/);
    expect(validateTarget({ projectKey: 'KAN', spaceKey: '~557058e209a771' }).spaceKey).toBe('~557058e209a771');
  });

  describe('time budget', () => {
    const budget = (ports: FakeSeedPorts, itemsMs: number, finishMs: number): SeedBudget => {
      const start = ports.clock;
      return { clock: () => ports.clock, itemsUntil: start + itemsMs, finishUntil: start + finishMs };
    };

    it('stops starting issues at the item deadline and reports what is left', async () => {
      const ports = new FakeSeedPorts();
      ports.issueMs = 2_000;
      const report = await loadDemo(ports, TARGET, NOW, budget(ports, 5_000, 3_000));
      expect(report.done).toBe(false);
      expect(ports.startedAt.every((t) => t < 5_000)).toBe(true);
      expect(ports.issues.size).toBeLessThan(13);
      expect(report.remaining).toBe(13 - ports.issues.size + pageDrafts().length + 1);
      expect(ports.changes.size).toBe(0);
    });

    it('finishes over repeated calls with no duplicates and the change records saved once', async () => {
      const ports = new FakeSeedPorts();
      ports.issueMs = 2_000;
      const reports: LoadReport[] = [];
      do reports.push(await loadDemo(ports, TARGET, NOW, budget(ports, 5_000, 3_000)));
      while (!reports.at(-1)!.done && reports.length < 20);
      const last = reports.at(-1)!;
      expect(last).toMatchObject({ done: true, remaining: 0 });
      expect(reports.length).toBeGreaterThan(1);
      expect(ports.issues.size).toBe(13);
      expect(new Set([...ports.issues.values()].map((d) => d.seedId)).size).toBe(13);
      expect(ports.pages.size).toBe(pageDrafts().length);
      expect(reports.flatMap((r) => r.issuesCreated)).toHaveLength(13);
      expect(ports.changes.get('CHG-301')).toBeDefined();
      expect(last.liveIssueKey).toBe([...ports.issues].find(([, d]) => d.seedId === 'live')![0]);
    });

    it('does not start the change-record step after the finish deadline, and does it on the next call', async () => {
      const ports = new FakeSeedPorts();
      ports.issueMs = 1_000;
      const first = await loadDemo(ports, TARGET, NOW, budget(ports, 60_000, 2_000));
      expect(ports.issues.size).toBe(13);
      expect(first).toMatchObject({ done: false, remaining: 1, changesSaved: 0 });
      expect(ports.changes.size).toBe(0);
      const second = await loadDemo(ports, TARGET, NOW, budget(ports, 60_000, 2_000));
      expect(second).toMatchObject({ done: true, remaining: 0, issuesCreated: [], issuesExisting: 13 });
      expect(ports.changes.size).toBeGreaterThan(0);
    });

    it('creates at most 4 issues at a time, and more than one', async () => {
      const ports = new FakeSeedPorts();
      await loadDemo(ports, TARGET, NOW);
      expect(ports.maxInFlight).toBe(4);
    });

    it('lets in-flight issues finish, starts no more, and rethrows when one create fails', async () => {
      const ports = new FakeSeedPorts();
      ports.failOn = issueDrafts(NOW)[1]!.summary;
      await expect(loadDemo(ports, TARGET, NOW)).rejects.toThrow(/create failed/);
      expect(ports.inFlight).toBe(0);
      expect(ports.startedAt.length).toBeLessThanOrEqual(5);
      expect(ports.changes.size).toBe(0);
    });

    it('removes over repeated calls and deletes the change records only at the end', async () => {
      const ports = new FakeSeedPorts();
      await loadDemo(ports, TARGET, NOW);
      ports.issueMs = 2_000;
      const reports: RemoveReport[] = [];
      do reports.push(await removeDemo(ports, TARGET, NOW, budget(ports, 5_000, 3_000)));
      while (!reports.at(-1)!.done && reports.length < 20);
      expect(reports.length).toBeGreaterThan(1);
      expect(reports[0]).toMatchObject({ done: false, changesDeleted: 0 });
      expect(reports.at(-1)).toMatchObject({ done: true, remaining: 0 });
      expect(reports.reduce((n, r) => n + r.issuesDeleted, 0)).toBe(13);
      expect(ports.issues.size).toBe(0);
      expect(ports.pages.size).toBe(0);
      expect(ports.changes.size).toBe(0);
    });
  });

  describe('an issue left without its seed marker by a timed-out run', () => {
    const orphanOf = (ports: FakeSeedPorts) => {
      const draft = issueDrafts(NOW)[0]!;
      ports.issues.set('KAN-500', { ...draft, labels: draft.labels.filter((l) => !l.startsWith('seed-')) });
      return draft;
    };

    it('is matched by the im-demo label and its summary, so load does not create a duplicate', async () => {
      const ports = new FakeSeedPorts();
      const draft = orphanOf(ports);
      const report = await loadDemo(ports, TARGET, NOW);
      expect(report.issuesExisting).toBe(1);
      expect(report.issuesCreated).toHaveLength(12);
      expect([...ports.issues.values()].filter((d) => d.summary === draft.summary)).toHaveLength(1);
    });

    it('is deleted by remove', async () => {
      const ports = new FakeSeedPorts();
      orphanOf(ports);
      const report = await removeDemo(ports, TARGET, NOW);
      expect(report.issuesDeleted).toBe(1);
      expect(ports.issues.size).toBe(0);
    });

    it('is not matched when it lacks the im-demo label', async () => {
      const ports = new FakeSeedPorts();
      const draft = issueDrafts(NOW)[0]!;
      ports.issues.set('KAN-501', { ...draft, labels: ['incident'] });
      const report = await removeDemo(ports, TARGET, NOW);
      expect(report.issuesDeleted).toBe(0);
      expect(ports.issues.has('KAN-501')).toBe(true);
    });
  });
});
