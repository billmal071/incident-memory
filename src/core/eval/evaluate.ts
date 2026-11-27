import { retrieve } from '../investigate.ts';
import { FakeChanges, FakeConfluence, FakeJira, FakeStore } from '../ports.ts';
import { SEED_RUNBOOKS, seedChanges, seedIncidents } from '../seed/index.ts';
import { minutesAgo } from '../seed/time.ts';
import { incidentText } from '../similar.ts';
import type { ChangeRecord, IncidentRecord, NewIncident } from '../types.ts';
import { keywordAny, keywordOverlap, type KeywordDoc } from './baseline.ts';
import { EVAL_CASES, type EvalCase } from './cases.ts';
import { hitAtK, mean, recallAtK } from './metrics.ts';

export const EVAL_NOW = '2026-06-01T12:00:00.000Z';
export const METHODS = ['incident-memory', 'keyword-any', 'keyword-overlap'] as const;
export type Method = (typeof METHODS)[number];

export interface MethodScores {
  similarRecall3: number;
  runbookHit1: number;
  changeHit3: number;
}

export interface Ranking {
  similar: string[];
  runbooks: string[];
  changes: string[];
}

export interface EvalReport {
  cases: number;
  counts: { similar: number; runbook: number; change: number };
  methods: Record<Method, MethodScores>;
  perCase: Array<{ id: string; method: Method } & Ranking>;
}

interface CaseWorld {
  incident: NewIncident;
  incidents: IncidentRecord[];
  changes: ChangeRecord[];
}

function worldFor(c: EvalCase, now: string): CaseWorld {
  const startedAt = minutesAgo(now, c.startedMinutesAgo);
  const start = Date.parse(startedAt);
  return {
    incident: { issueKey: c.id, summary: c.summary, description: c.description, service: c.service, startedAt },
    incidents: seedIncidents(now).filter((i) => i.resolvedAt !== null && Date.parse(i.resolvedAt) <= start),
    changes: seedChanges(now).filter((ch) => Date.parse(ch.at) <= start),
  };
}

async function rankOurs(world: CaseWorld): Promise<Ranking> {
  const ports = {
    jira: new FakeJira(world.incidents),
    confluence: new FakeConfluence(SEED_RUNBOOKS),
    changes: new FakeChanges(world.changes),
    store: new FakeStore(),
  };
  const context = await retrieve(ports, world.incident, { now: world.incident.startedAt, similarLimit: 3, runbookLimit: 3, changeLimit: 3 });
  return {
    similar: context.similar.map((s) => s.key),
    runbooks: context.runbooks.map((r) => r.pageId),
    changes: context.changes.map((c) => c.id),
  };
}

function rankKeyword(world: CaseWorld, rank: (query: string, docs: KeywordDoc[]) => string[]): Ranking {
  const query = `${world.incident.summary}\n${world.incident.description}`;
  return {
    similar: rank(query, world.incidents.map((i) => ({ id: i.issueKey, text: incidentText(i), order: Date.parse(i.createdAt) }))),
    runbooks: rank(query, SEED_RUNBOOKS.map((r) => ({ id: r.pageId, text: `${r.title} ${r.labels.join(' ')} ${r.body}`, order: 0 }))),
    changes: rank(query, world.changes.map((c) => ({ id: c.id, text: `${c.type} ${c.service} ${c.ref} ${c.title} ${c.diffSummary ?? ''}`, order: Date.parse(c.at) }))),
  };
}

function score(cases: EvalCase[], rankings: Ranking[]): MethodScores {
  const pairs = cases.map((c, i) => ({ c, r: rankings[i]! }));
  return {
    similarRecall3: mean(pairs.map(({ c, r }) => recallAtK(r.similar, c.goldSimilar, 3))) ?? 0,
    runbookHit1: mean(pairs.filter(({ c }) => c.goldRunbook).map(({ c, r }) => hitAtK(r.runbooks, c.goldRunbook!, 1))) ?? 0,
    changeHit3: mean(pairs.filter(({ c }) => c.goldChange).map(({ c, r }) => hitAtK(r.changes, c.goldChange!, 3))) ?? 0,
  };
}

export async function evaluate(cases: EvalCase[] = EVAL_CASES, now: string = EVAL_NOW): Promise<EvalReport> {
  const worlds = cases.map((c) => worldFor(c, now));
  const rankings: Record<Method, Ranking[]> = {
    'incident-memory': await Promise.all(worlds.map(rankOurs)),
    'keyword-any': worlds.map((w) => rankKeyword(w, keywordAny)),
    'keyword-overlap': worlds.map((w) => rankKeyword(w, keywordOverlap)),
  };
  return {
    cases: cases.length,
    counts: {
      similar: cases.length,
      runbook: cases.filter((c) => c.goldRunbook).length,
      change: cases.filter((c) => c.goldChange).length,
    },
    methods: Object.fromEntries(METHODS.map((m) => [m, score(cases, rankings[m])])) as Record<Method, MethodScores>,
    perCase: METHODS.flatMap((method) => cases.map((c, i) => ({ id: c.id, method, ...rankings[method][i]! }))),
  };
}

export function renderTable(report: EvalReport): string {
  const { counts } = report;
  const rows = METHODS.map((m) => {
    const s = report.methods[m];
    return `| ${m} | ${s.similarRecall3.toFixed(2)} | ${s.runbookHit1.toFixed(2)} | ${s.changeHit3.toFixed(2)} |`;
  });
  return [
    `| Method | Similar recall@3 (n=${counts.similar}) | Runbook hit@1 (n=${counts.runbook}) | Suspect change hit@3 (n=${counts.change}) |`,
    '|---|---|---|---|',
    ...rows,
  ].join('\n');
}
