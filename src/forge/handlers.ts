import { changeWindow, DEFAULT_CHANGE_WINDOW_MINUTES, findSuspectChanges } from '../core/changes';
import { investigate as investigateEvidence, LLM_TIMEOUT_MS, writeHypotheses, type InvestigateInput } from '../core/hypotheses/index';
import type { Ports } from '../core/ports';
import { draftPostmortem as buildPostmortem } from '../core/postmortem';
import { findRunbooks } from '../core/runbooks';
import { findSimilarIncidents as rankSimilar } from '../core/similar';
import type { IssueComment, NewIncident } from '../core/types';

export interface ActionPayload {
  issueKey?: unknown;
  issueId?: unknown;
  text?: unknown;
  service?: unknown;
  limit?: unknown;
  context?: { jira?: { issueKey?: unknown } };
}

type Failure = { ok: false; error: string };
type Result<T> = ({ ok: true } & T) | Failure;

const RUNBOOK_LABEL = 'runbook';
const TEXT_CAP = 500;
const COMMENT_CAP = 2000;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 10;
const NO_GUESS = 'Say so and do not guess.';
// Forge stops a function after 25 s; the rest is left for start-up and saving the result.
export const INVESTIGATE_BUDGET_MS = 20_000;
const MIN_LLM_MS = 3_000;

export function makeHandlers(portsFor: () => Ports, clock: () => number = Date.now) {
  const now = () => new Date(clock()).toISOString();

  return {
    findSimilarIncidents: (payload: ActionPayload) =>
      run('find-similar-incidents', async () => {
        const ports = portsFor();
        const incident = await resolveIncident(ports, payload, now());
        if (typeof incident === 'string') return fail(incident);
        const pool = await ports.jira.searchIncidents({ resolvedOnly: true });
        const similar = rankSimilar(incident, pool, { now: now(), limit: clampLimit(payload.limit) }).map((s) => {
          const record = pool.find((p) => p.issueKey === s.key)!;
          return {
            key: s.key,
            summary: cap(record.summary),
            score: s.score,
            why: s.why,
            ...(record.rootCause ? { rootCause: cap(record.rootCause) } : {}),
            ...(record.resolution ? { resolution: cap(record.resolution) } : {}),
          };
        });
        return { ok: true as const, issueKey: incident.issueKey, similar, ...emptyMessage(similar, `No similar resolved incidents found. ${NO_GUESS}`) };
      }),

    findRunbooks: (payload: ActionPayload) =>
      run('find-runbooks', async () => {
        const ports = portsFor();
        const incident = await resolveIncident(ports, payload, now());
        if (typeof incident === 'string') return fail(incident);
        const pages = await ports.confluence.searchRunbooks({ label: RUNBOOK_LABEL });
        const runbooks = findRunbooks(incident, pages, { limit: clampLimit(payload.limit, 3) }).map((r) => {
          const url = pages.find((p) => p.pageId === r.pageId)?.url;
          return { ...r, ...(url ? { url } : {}) };
        });
        return {
          ok: true as const,
          issueKey: incident.issueKey,
          runbooks,
          ...emptyMessage(runbooks, `No runbook labelled "${RUNBOOK_LABEL}" matches this incident. ${NO_GUESS}`),
        };
      }),

    findRecentChanges: (payload: ActionPayload) =>
      run('find-recent-changes', async () => {
        const ports = portsFor();
        const incident = await resolveIncident(ports, payload, now());
        if (typeof incident === 'string') return fail(incident);
        const windowMinutes = DEFAULT_CHANGE_WINDOW_MINUTES;
        const base = { ok: true as const, issueKey: incident.issueKey, service: incident.service, windowMinutes };
        if (!incident.service) {
          return { ...base, changes: [], message: 'The incident has no service (add a service-<name> label), so changes cannot be matched.' };
        }
        const recent = await ports.changes.query(changeWindow(incident, windowMinutes));
        const changes = findSuspectChanges(incident, recent, { windowMinutes, limit: clampLimit(payload.limit, 3) }).map((c) => {
          const url = recent.find((r) => r.id === c.id)?.url;
          return { ...c, ...(url ? { url } : {}) };
        });
        return {
          ...base,
          changes,
          ...emptyMessage(changes, `No changes to ${incident.service} in the ${windowMinutes} minutes before the incident started. ${NO_GUESS}`),
        };
      }),

    investigate: (payload: ActionPayload) =>
      run('investigate', async () => {
        const started = clock();
        const ports = portsFor();
        const incident = await resolveIncident(ports, payload, now());
        if (typeof incident === 'string') return fail(incident);
        const key = issueKeyOf(payload);
        const [pool, pages, recent, comments] = await Promise.all([
          ports.jira.searchIncidents({ resolvedOnly: true }),
          ports.confluence.searchRunbooks({ label: RUNBOOK_LABEL }),
          incident.service ? ports.changes.query(changeWindow(incident, DEFAULT_CHANGE_WINDOW_MINUTES)) : Promise.resolve([]),
          key ? ports.jira.getComments(key) : Promise.resolve([]),
        ]);
        const similar = rankSimilar(incident, pool, { now: now(), limit: DEFAULT_LIMIT });
        const records = similar.map((s) => pool.find((p) => p.issueKey === s.key)!);
        const runbooks = findRunbooks(incident, pages, {
          limit: 3,
          linkedFrom: records.map((r) => ({ key: r.issueKey, runbookIds: r.runbookIds })),
        });
        const changes = findSuspectChanges(incident, recent, { windowMinutes: DEFAULT_CHANGE_WINDOW_MINUTES, limit: 3 });
        const input: InvestigateInput = {
          incident: { key: incident.issueKey, summary: incident.summary, description: incident.description, comments: comments.map((c) => c.body) },
          similar: records.map((r) => ({
            key: r.issueKey,
            summary: cap(r.summary),
            ...(r.rootCause ? { rootCause: cap(r.rootCause) } : {}),
            ...(r.resolution ? { resolution: cap(r.resolution) } : {}),
          })),
          runbooks: runbooks.map((r) => ({ id: r.pageId, title: r.title, body: pages.find((p) => p.pageId === r.pageId)?.body ?? '' })),
          changes: changes.map((c) => {
            const type = recent.find((r) => r.id === c.id)?.type;
            return { id: c.id, title: c.title, minutesBefore: c.minutesBefore, ...(type ? { type } : {}) };
          }),
        };
        const investigation = {
          issueKey: incident.issueKey,
          createdAt: now(),
          ...(await reason(ports, input, INVESTIGATE_BUDGET_MS - (clock() - started))),
          sources: { incidents: records.map((r) => r.issueKey), runbooks: runbooks.map((r) => r.pageId), comments: comments.map((c) => c.id) },
        };
        if (!key) return { ok: true as const, stored: false, ...investigation };
        try {
          await ports.store.set(investigationKey(key), investigation);
          return { ok: true as const, stored: true, ...investigation };
        } catch (error) {
          return { ok: true as const, stored: false, storeError: (error as Error).message, ...investigation };
        }
      }),

    getInvestigation: (payload: ActionPayload) =>
      run('get-investigation', async () => {
        const ports = portsFor();
        const key = issueKeyOf(payload);
        if (!key) return fail('Open an incident issue or give an issue key.');
        if (!(await ports.jira.getIncident(key))) return fail(notVisible(key));
        const investigation = await ports.store.get<{ sources?: Partial<Sources> }>(investigationKey(key));
        if (investigation === undefined) return { ok: true as const, found: false, message: `No investigation is stored for ${key} yet.` };
        // A copy without recorded sources cannot be checked against what this reader may see, so it is not shown.
        if (!investigation.sources || !(await canSeeSources(ports, key, investigation.sources))) {
          return {
            ok: true as const,
            found: false,
            message: `The stored investigation for ${key} was built from items you cannot see. Run investigate to get one built from what you can see.`,
          };
        }
        return { ok: true as const, found: true, investigation };
      }),

    // Read only: gathers evidence like the other actions and RETURNS the draft. Nothing is written
    // to Jira, Confluence or storage.
    draftPostmortem: (payload: ActionPayload) =>
      run('draft-postmortem', async () => {
        const ports = portsFor();
        const key = issueKeyOf(payload);
        if (!key) return fail('Open an incident issue or give an issue key.');
        const record = await ports.jira.getIncident(key);
        if (!record) return fail(notVisible(key));
        const incident: NewIncident = { issueKey: record.issueKey, summary: record.summary, description: record.description, service: record.service, startedAt: record.createdAt };

        const pool = await ports.jira.searchIncidents({ resolvedOnly: true });
        const similar = rankSimilar(incident, pool, { now: now(), limit: DEFAULT_LIMIT }).map((s) => {
          const past = pool.find((p) => p.issueKey === s.key)!;
          return { key: s.key, summary: past.summary, score: s.score, rootCause: past.rootCause, resolution: past.resolution };
        });
        const pages = await ports.confluence.searchRunbooks({ label: RUNBOOK_LABEL });
        const runbooks = findRunbooks(incident, pages, { limit: 3 }).map((r) => ({ pageId: r.pageId, title: r.title }));
        const recent = record.service ? await ports.changes.query(changeWindow(incident)) : [];
        const suspects = new Set(findSuspectChanges(incident, recent, { limit: 3 }).map((c) => c.id));
        const changes = recent.filter((c) => suspects.has(c.id)).map((c) => ({ id: c.id, title: c.title, type: c.type, service: c.service, at: c.at }));

        const draft = await buildPostmortem({
          incident: { key: record.issueKey, summary: record.summary, description: record.description, createdAt: record.createdAt, service: record.service, comments: record.comments },
          similar,
          runbooks,
          changes,
        });
        return { ok: true as const, draft };
      }),

    fetchComments: (payload: ActionPayload) =>
      run('fetch-comments', async () => {
        const ports = portsFor();
        const key = issueKeyOf(payload) ?? stringInput(payload.issueId);
        if (!key) return fail('Open an incident issue or give an issue key.');
        const comments: IssueComment[] = (await ports.jira.getComments(key)).map((c) => ({ ...c, body: cap(c.body, COMMENT_CAP) }));
        return { ok: true as const, issueKey: key, comments, ...emptyMessage(comments, `${key} has no comments.`) };
      }),
  };
}

interface Sources {
  incidents: string[];
  runbooks: string[];
  comments: string[];
}

const investigationKey = (issueKey: string) => `investigation:${issueKey}`;

async function reason(ports: Ports, input: InvestigateInput, msLeft: number) {
  const ruleBased = investigateEvidence(input);
  if (!ports.llm) return { ...ruleBased, mode: 'rule-based' as const };
  if (msLeft < MIN_LLM_MS) return { ...ruleBased, mode: 'rule-based' as const, fallbackReason: 'no time left for the llm call' };
  const written = await writeHypotheses(ports.llm, input, { timeoutMs: Math.min(LLM_TIMEOUT_MS, msLeft) });
  if (!written.ok) return { ...ruleBased, mode: 'rule-based' as const, fallbackReason: written.reason };
  const { ok, ...llm } = written;
  return { status: 'ok' as const, mode: 'llm' as const, ...llm };
}

async function canSeeSources(ports: Ports, issueKey: string, sources: Partial<Sources>): Promise<boolean> {
  const [incidents, runbooks, comments] = await Promise.all([
    Promise.all((sources.incidents ?? []).map((k) => ports.jira.getIncident(k))),
    Promise.all((sources.runbooks ?? []).map((id) => ports.confluence.getRunbook(id))),
    sources.comments?.length ? ports.jira.getComments(issueKey) : Promise.resolve([]),
  ]);
  const visibleComments = new Set(comments.map((c) => c.id));
  return incidents.every((i) => i !== null) && runbooks.every((r) => r !== null) && (sources.comments ?? []).every((id) => visibleComments.has(id));
}

async function run<T>(action: string, body: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await body();
  } catch (error) {
    return fail(`${action} failed: ${(error as Error).message}`);
  }
}

async function resolveIncident(ports: Ports, payload: ActionPayload, now: string): Promise<NewIncident | string> {
  const key = issueKeyOf(payload);
  if (key) {
    const record = await ports.jira.getIncident(key);
    if (!record) return notVisible(key);
    return { issueKey: record.issueKey, summary: record.summary, description: record.description, service: record.service, startedAt: record.createdAt };
  }
  const text = stringInput(payload.text);
  if (text) return { issueKey: 'described-incident', summary: cap(text, COMMENT_CAP), description: '', service: stringInput(payload.service) ?? '', startedAt: now };
  return 'Open an incident issue, give an issue key, or describe the incident.';
}

function issueKeyOf(payload: ActionPayload): string | undefined {
  return stringInput(payload.context?.jira?.issueKey) ?? stringInput(payload.issueKey);
}

function stringInput(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function clampLimit(value: unknown, fallback = DEFAULT_LIMIT): number {
  const n = Math.floor(Number(value));
  if (value === undefined || value === null || value === '' || Number.isNaN(n)) return fallback;
  return Math.min(MAX_LIMIT, Math.max(1, n));
}

function cap(text: string, max = TEXT_CAP): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function emptyMessage(items: unknown[], message: string): { message?: string } {
  return items.length === 0 ? { message } : {};
}

function notVisible(key: string): string {
  return `Issue ${key} was not found, or you do not have permission to see it.`;
}

function fail(error: string): Failure {
  return { ok: false, error };
}
