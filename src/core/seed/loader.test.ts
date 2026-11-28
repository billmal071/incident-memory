import { describe, expect, it } from 'vitest';
import type { ChangeRecord } from '../types';
import { DEMO_LABEL, issueDrafts, loadDemo, type FoundIssue, type IssueDraft, type PageDraft, pageDrafts, removeDemo, type SeedPorts, validateTarget } from './loader';

const NOW = '2026-11-28T12:00:00.000Z';
const TARGET = { projectKey: 'KAN', spaceKey: 'IMDEMO' };

class FakeSeedPorts implements SeedPorts {
  issues = new Map<string, IssueDraft>();
  pages = new Map<string, PageDraft>();
  changes = new Map<string, ChangeRecord>();
  private n = 1;
  createdAt = '2026-11-28T10:00:00.000Z';

  async findDemoIssues(): Promise<FoundIssue[]> {
    return [...this.issues].map(([key, d]) => ({ key, labels: d.labels, createdAt: this.createdAt }));
  }
  async createIssue(_p: string, draft: IssueDraft): Promise<string> {
    const key = `KAN-${(this.n += 1)}`;
    this.issues.set(key, draft);
    return key;
  }
  async deleteIssue(key: string): Promise<void> {
    this.issues.delete(key);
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
});
