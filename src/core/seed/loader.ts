import type { ChangeRecord } from '../types';
import { seedChanges } from './changes';
import { seedIncidents } from './incidents';
import { SEED_RUNBOOKS } from './runbooks';

export const DEMO_LABEL = 'im-demo';
export const LIVE_LABEL = 'im-demo-live';
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const SPACE_KEY = /^~?[A-Za-z0-9_-]{1,255}$/;
export const SEED_CONCURRENCY = 4;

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
  summary?: string;
  createdAt?: string;
}

export interface CreatedIssue {
  key: string;
  createdAt: string;
}

export interface SeedBudget {
  clock: () => number;
  itemsUntil: number;
  finishUntil: number;
}

const UNLIMITED: SeedBudget = { clock: () => 0, itemsUntil: Infinity, finishUntil: Infinity };

export interface SeedPorts {
  findDemoIssues(projectKey: string): Promise<FoundIssue[]>;
  createIssue(projectKey: string, draft: IssueDraft, created: (key: string) => Promise<void>): Promise<string>;
  deleteIssue(key: string): Promise<boolean>;
  issueExists(key: string): Promise<boolean>;
  rememberIssue(projectKey: string, seedId: string, issue: CreatedIssue): Promise<void>;
  rememberedIssues(projectKey: string): Promise<Map<string, CreatedIssue>>;
  forgetIssue(projectKey: string, seedId: string): Promise<void>;
  findPage(spaceKey: string, title: string): Promise<string | undefined>;
  createPage(spaceKey: string, draft: PageDraft): Promise<string>;
  deletePage(pageId: string): Promise<boolean>;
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
  done: boolean;
  remaining: number;
}

export interface RemoveReport {
  issuesDeleted: number;
  pagesDeleted: number;
  changesDeleted: number;
  done: boolean;
  remaining: number;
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

function demoIssueMatcher(drafts: IssueDraft[]) {
  const bySeedLabel = new Map(drafts.map((d) => [seedLabel(d.seedId), d]));
  const bySummary = new Map(drafts.map((d) => [d.summary, d]));
  return (issue: FoundIssue): IssueDraft | undefined => {
    const marked = issue.labels.map((l) => bySeedLabel.get(l)).find((d) => d !== undefined);
    if (marked) return marked;
    // A run that timed out mid-create leaves the issue without its seed marker.
    return issue.labels.includes(DEMO_LABEL) && issue.summary !== undefined ? bySummary.get(issue.summary) : undefined;
  };
}

async function runWithin(budget: SeedBudget, tasks: Array<() => Promise<void>>): Promise<number> {
  let next = 0;
  let failed: { error: unknown } | undefined;
  const worker = async () => {
    while (!failed && next < tasks.length && budget.clock() < budget.itemsUntil) {
      const task = tasks[next++]!;
      try {
        await task();
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: SEED_CONCURRENCY }, worker));
  if (failed) throw failed.error;
  return tasks.length - next;
}

export async function loadDemo(ports: SeedPorts, target: SeedTarget, now: string, budget: SeedBudget = UNLIMITED): Promise<LoadReport> {
  const t = validateTarget(target);
  const drafts = issueDrafts(now);
  const existing = await ports.findDemoIssues(t.projectKey);
  const matchDraft = demoIssueMatcher(drafts);
  const have = new Set(existing.map(matchDraft).filter((d) => d !== undefined).map((d) => d.seedId));
  const remembered = await stillPresent(ports, t.projectKey, have);
  for (const seedId of remembered.keys()) have.add(seedId);
  const report: LoadReport = { issuesCreated: [], issuesExisting: 0, pagesCreated: 0, pagesExisting: 0, changesSaved: 0, liveIssueKey: null, done: false, remaining: 0 };
  let writes = 0;

  const tasks: Array<() => Promise<void>> = [];
  for (const draft of drafts) {
    if (have.has(draft.seedId)) {
      report.issuesExisting += 1;
      continue;
    }
    tasks.push(async () => {
      writes += 1;
      const key = await ports.createIssue(t.projectKey, draft, (created) => ports.rememberIssue(t.projectKey, draft.seedId, { key: created, createdAt: now }));
      report.issuesCreated.push(key);
      if (draft.seedId === 'live') report.liveIssueKey = key;
    });
  }
  for (const draft of pageDrafts()) {
    tasks.push(async () => {
      if (await ports.findPage(t.spaceKey, draft.title)) {
        report.pagesExisting += 1;
        return;
      }
      writes += 1;
      await ports.createPage(t.spaceKey, draft);
      report.pagesCreated += 1;
    });
  }
  const live = existing.find((i) => i.labels.includes(LIVE_LABEL)) ?? remembered.get('live');
  report.remaining = await runWithin(budget, tasks);
  report.liveIssueKey ??= live?.key ?? null;
  if (report.remaining > 0 || (writes > 0 && budget.clock() >= budget.finishUntil)) {
    report.remaining += 1;
    return report;
  }

  // Anchor change times to the live incident so "20 minutes before the incident" stays true on every load,
  // and replace earlier copies so repeated loads never duplicate records.
  const anchor = live?.createdAt ?? now;
  const changes = seedChanges(anchor);
  await ports.deleteChangesById(changes.map((c) => c.id));
  await ports.saveChanges(changes);
  report.changesSaved = changes.length;
  report.done = true;
  return report;
}

async function stillPresent(ports: SeedPorts, projectKey: string, found: Set<string>): Promise<Map<string, CreatedIssue>> {
  const unseen = [...(await ports.rememberedIssues(projectKey))].filter(([seedId]) => !found.has(seedId));
  const present = new Map<string, CreatedIssue>();
  await Promise.all(
    unseen.map(async ([seedId, issue]) => {
      if (await ports.issueExists(issue.key)) present.set(seedId, issue);
    }),
  );
  return present;
}

export async function removeDemo(ports: SeedPorts, target: SeedTarget, now: string, budget: SeedBudget = UNLIMITED): Promise<RemoveReport> {
  const t = validateTarget(target);
  const report: RemoveReport = { issuesDeleted: 0, pagesDeleted: 0, changesDeleted: 0, done: false, remaining: 0 };
  const matchDraft = demoIssueMatcher(issueDrafts(now));
  // Only delete issues this loader created: a user label alone is not proof.
  const targets = new Map<string, string | undefined>(
    (await ports.findDemoIssues(t.projectKey)).filter((i) => matchDraft(i) !== undefined).map((i) => [i.key, undefined]),
  );
  for (const [seedId, issue] of await ports.rememberedIssues(t.projectKey)) targets.set(issue.key, seedId);
  let writes = 0;
  const tasks: Array<() => Promise<void>> = [];
  for (const [key, seedId] of targets) {
    tasks.push(async () => {
      writes += 1;
      if (await ports.deleteIssue(key)) report.issuesDeleted += 1;
      if (seedId !== undefined) await ports.forgetIssue(t.projectKey, seedId);
    });
  }
  for (const draft of pageDrafts()) {
    tasks.push(async () => {
      const id = await ports.findPage(t.spaceKey, draft.title);
      if (!id) return;
      writes += 1;
      if (await ports.deletePage(id)) report.pagesDeleted += 1;
    });
  }
  report.remaining = await runWithin(budget, tasks);
  if (report.remaining > 0 || (writes > 0 && budget.clock() >= budget.finishUntil)) {
    report.remaining += 1;
    return report;
  }
  report.changesDeleted = await ports.deleteChangesById(seedChanges(now).map((c) => c.id));
  report.done = true;
  return report;
}
