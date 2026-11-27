import { bm25 } from './bm25.ts';
import { tokenize } from './text.ts';
import type { RunbookMatch, RunbookRecord } from './types.ts';

export interface RunbookQuery {
  summary: string;
  description: string;
}

export interface RunbookOptions {
  limit?: number;
  linkedFrom?: Array<{ key: string; runbookIds: string[] }>;
}

const TEXT_WEIGHT = 0.7;
const LINKED_WEIGHT = 0.3;

export function runbookTokens(runbook: RunbookRecord): string[] {
  const heading = tokenize(`${runbook.title} ${runbook.labels.join(' ')}`, { synonyms: true });
  return [...heading, ...heading, ...tokenize(runbook.body, { synonyms: true })];
}

export function findRunbooks(query: RunbookQuery, runbooks: RunbookRecord[], options: RunbookOptions = {}): RunbookMatch[] {
  const queryTokens = tokenize(`${query.summary}\n${query.description}`, { synonyms: true });
  const text = bm25(queryTokens, runbooks.map(runbookTokens));
  const maxText = Math.max(0, ...text.map((t) => t.score));

  return runbooks
    .map((runbook, i) => {
      const { score: raw, matched } = text[i]!;
      const linkedBy = (options.linkedFrom ?? []).filter((s) => s.runbookIds.includes(runbook.pageId)).map((s) => s.key);
      const score = TEXT_WEIGHT * (maxText > 0 ? raw / maxText : 0) + (linkedBy.length > 0 ? LINKED_WEIGHT : 0);
      return { pageId: runbook.pageId, title: runbook.title, score, why: explain(matched, linkedBy) };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.pageId.localeCompare(b.pageId))
    .slice(0, options.limit ?? 3)
    .map((r) => ({ ...r, score: Math.round(r.score * 1000) / 1000 }));
}

function explain(matched: string[], linkedBy: string[]): string {
  const parts: string[] = [];
  if (matched.length > 0) parts.push(`matched: ${matched.join(', ')}`);
  if (linkedBy.length > 0) parts.push(`used by similar incidents ${linkedBy.join(', ')}`);
  return parts.join('; ');
}
