import type { ChangeRecord } from '../types';
import { seedChanges } from './changes';
import { seedIncidents } from './incidents';
import { SEED_RUNBOOKS } from './runbooks';

export const DEMO_LABEL = 'im-demo';
export const LIVE_LABEL = 'im-demo-live';
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const SPACE_KEY = /^~?[A-Za-z0-9_-]{1,255}$/;

export interface SeedTarget {
  projectKey: string;
  spaceKey: string;
}

export interface IssueDraft {
  seedId: string;
  summary: string;
  description: string;
  service: string;
  comments: string[];
  resolved: boolean;
  labels: string[];
}

export interface PageDraft {
  title: string;
  labels: string[];
  body: string;
}

export interface FoundIssue {
  key: string;
  labels: string[];
  createdAt?: string;
}

export interface SeedPorts {
  findDemoIssues(projectKey: string): Promise<FoundIssue[]>;
  createIssue(projectKey: string, draft: IssueDraft): Promise<string>;
  deleteIssue(key: string): Promise<void>;
  findPage(spaceKey: string, title: string): Promise<string | undefined>;
  createPage(spaceKey: string, draft: PageDraft): Promise<string>;
  deletePage(pageId: string): Promise<void>;
  saveChanges(changes: ChangeRecord[]): Promise<void>;
  deleteChangesById(ids: string[]): Promise<number>;
}

export interface LoadReport {
  issuesCreated: string[];
  issuesExisting: number;
  pagesCreated: number;
  pagesExisting: number;
  changesSaved: number;
  liveIssueKey: string | null;
}

export interface RemoveReport {
  issuesDeleted: number;
  pagesDeleted: number;
  changesDeleted: number;
}

export function validateTarget(target: SeedTarget): SeedTarget {
  if (!PROJECT_KEY.test(target.projectKey)) throw new Error('Project key must be 2 to 10 capital letters or digits, for example KAN.');
  if (!SPACE_KEY.test(target.spaceKey)) throw new Error('Space key may only contain letters, digits, dashes and underscores.');
  return target;
}

export function seedLabel(seedId: string): string {
  return `seed-${seedId.toLowerCase()}`;
}

export function issueDrafts(now: string): IssueDraft[] {
  const history = seedIncidents(now).map((i) => ({
    seedId: i.issueKey,
    summary: i.summary,
    description: i.description,
    service: i.service,
    comments: i.comments.map((c) => c.body),
    resolved: true,
    labels: ['incident', DEMO_LABEL, `service-${i.service}`, seedLabel(i.issueKey)],
  }));
  const live: IssueDraft = {
    seedId: 'live',
    summary: 'Checkout API 5xx spike after release',
    description: 'Checkout error rate jumped to 25% a few minutes ago. Customers cannot place orders.',
    service: 'checkout-api',
    comments: [],
    resolved: false,
    labels: ['incident', DEMO_LABEL, LIVE_LABEL, 'service-checkout-api', seedLabel('live')],
  };
  return [...history, live];
}

export function pageDrafts(): PageDraft[] {
  return SEED_RUNBOOKS.map((r) => ({ title: pageTitle(r.pageId, r.title), labels: r.labels, body: r.body }));
}

function pageTitle(id: string, title: string): string {
  return `${id} ${title}`;
}

export async function loadDemo(ports: SeedPorts, target: SeedTarget, now: string): Promise<LoadReport> {
  const t = validateTarget(target);
  const existing = await ports.findDemoIssues(t.projectKey);
  const have = new Set(existing.flatMap((i) => i.labels));
  const report: LoadReport = { issuesCreated: [], issuesExisting: 0, pagesCreated: 0, pagesExisting: 0, changesSaved: 0, liveIssueKey: null };

  for (const draft of issueDrafts(now)) {
    if (have.has(seedLabel(draft.seedId))) {
      report.issuesExisting += 1;
      continue;
    }
    const key = await ports.createIssue(t.projectKey, draft);
    report.issuesCreated.push(key);
    if (draft.seedId === 'live') report.liveIssueKey = key;
  }
  report.liveIssueKey ??= existing.find((i) => i.labels.includes(LIVE_LABEL))?.key ?? null;

  for (const draft of pageDrafts()) {
    if (await ports.findPage(t.spaceKey, draft.title)) {
      report.pagesExisting += 1;
      continue;
    }
    await ports.createPage(t.spaceKey, draft);
    report.pagesCreated += 1;
  }

  // Anchor change times to the live incident so "20 minutes before the incident" stays true on every load,
  // and replace earlier copies so repeated loads never duplicate records.
  const live = existing.find((i) => i.labels.includes(LIVE_LABEL));
  const anchor = live?.createdAt ?? now;
  const changes = seedChanges(anchor);
  await ports.deleteChangesById(changes.map((c) => c.id));
  await ports.saveChanges(changes);
  report.changesSaved = changes.length;
  return report;
}

export async function removeDemo(ports: SeedPorts, target: SeedTarget, now: string): Promise<RemoveReport> {
  const t = validateTarget(target);
  const report: RemoveReport = { issuesDeleted: 0, pagesDeleted: 0, changesDeleted: 0 };
  const known = new Set(issueDrafts(now).flatMap((d) => d.labels.filter((l) => l.startsWith('seed-'))));
  for (const issue of await ports.findDemoIssues(t.projectKey)) {
    // Only delete issues this loader created: a user label alone is not proof.
    if (!issue.labels.some((l) => known.has(l))) continue;
    await ports.deleteIssue(issue.key);
    report.issuesDeleted += 1;
  }
  for (const draft of pageDrafts()) {
    const id = await ports.findPage(t.spaceKey, draft.title);
    if (!id) continue;
    await ports.deletePage(id);
    report.pagesDeleted += 1;
  }
  report.changesDeleted = await ports.deleteChangesById(seedChanges(now).map((c) => c.id));
  return report;
}
