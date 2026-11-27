import { bm25 } from './bm25.ts';
import { tokenize } from './text.ts';
import type { IncidentRecord, SimilarIncident } from './types.ts';

export interface IncidentQuery {
  issueKey?: string;
  summary: string;
  description: string;
  service: string;
}

export interface SimilarOptions {
  now: string;
  limit?: number;
  recencyHalfLifeDays?: number;
}

export const TEXT_WEIGHT = 0.8;
export const SERVICE_WEIGHT = 0.1;
export const RECENCY_WEIGHT = 0.1;
const DAY_MS = 86_400_000;

const INCIDENT_CHATTER = new Set(
  tokenize('error fail failure issue customer user report start minute rate request page call now see seem hit return', { synonyms: true }),
);

function textTerms(text: string, services: string[]): string[] {
  const serviceWords = new Set(services.flatMap((s) => tokenize(s, { synonyms: true })));
  return tokenize(text, { synonyms: true }).filter((t) => !INCIDENT_CHATTER.has(t) && !serviceWords.has(t));
}

export function incidentText(incident: IncidentRecord): string {
  return [incident.summary, incident.description, ...incident.comments.map((c) => c.body)].join('\n');
}

export function findSimilarIncidents(
  query: IncidentQuery,
  candidates: IncidentRecord[],
  options: SimilarOptions,
): SimilarIncident[] {
  const pool = candidates.filter((c) => c.issueKey !== query.issueKey);
  const queryTokens = textTerms(`${query.summary}\n${query.description}`, [query.service, ...pool.map((c) => c.service)]);
  const text = bm25(queryTokens, pool.map((c) => tokenize(incidentText(c), { synonyms: true })));
  const maxText = Math.max(0, ...text.map((t) => t.score));
  const now = Date.parse(options.now);
  const halfLife = options.recencyHalfLifeDays ?? 90;

  return pool
    .map((incident, i) => {
      const { score: raw, matched } = text[i]!;
      const sameService = incident.service === query.service;
      const ageDays = Math.max(0, Math.floor((now - Date.parse(incident.resolvedAt ?? incident.createdAt)) / DAY_MS));
      const score =
        TEXT_WEIGHT * (maxText > 0 ? raw / maxText : 0) +
        SERVICE_WEIGHT * (sameService ? 1 : 0) +
        RECENCY_WEIGHT * 0.5 ** (ageDays / halfLife);
      return { key: incident.issueKey, raw, score, why: explain(matched, sameService ? incident.service : null, ageDays) };
    })
    .filter((r) => r.raw > 0)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .slice(0, options.limit ?? 5)
    .map(({ key, score, why }) => ({ key, score: round(score), why }));
}

function explain(matched: string[], sameService: string | null, ageDays: number): string {
  const parts = [`shared terms: ${matched.join(', ')}`];
  if (sameService) parts.push(`same service ${sameService}`);
  parts.push(`resolved ${ageDays} days ago`);
  return parts.join('; ');
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
