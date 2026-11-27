import type { LlmPort, RerankItem } from './ports.ts';
import type { IncidentRecord, SimilarIncident } from './types.ts';
import { guardUntrusted } from './validate.ts';

export interface RerankQuery {
  issueKey: string;
  summary: string;
  description: string;
}

export type RerankMode = 'llm' | 'bm25';

export interface RerankOutcome {
  mode: RerankMode;
  similar: SimilarIncident[];
  error?: string;
}

export async function rerankSimilar(
  llm: LlmPort,
  query: RerankQuery,
  similar: SimilarIncident[],
  records: IncidentRecord[],
): Promise<RerankOutcome> {
  if (similar.length < 2) return { mode: 'bm25', similar };

  let items: unknown;
  try {
    items = await llm.rerank({
      query: guardUntrusted(`${query.summary}\n${query.description}`, `issue ${query.issueKey}`).wrapped,
      candidates: similar.map((s) => ({ id: s.key, text: candidateText(s.key, records) })),
    });
  } catch (error) {
    return { mode: 'bm25', similar, error: `rerank failed: ${(error as Error).message}` };
  }

  const byKey = new Map(similar.map((s) => [s.key, s]));
  const chosen = new Map<string, string>();
  for (const item of Array.isArray(items) ? items : []) {
    if (isRerankItem(item) && byKey.has(item.id) && !chosen.has(item.id)) chosen.set(item.id, item.reason);
  }
  if (chosen.size === 0) return { mode: 'bm25', similar, error: 'rerank returned no known ids' };

  const reordered = [...chosen].map(([key, reason]) => {
    const s = byKey.get(key)!;
    return { ...s, why: `llm: ${reason}; ${s.why}` };
  });
  return { mode: 'llm', similar: [...reordered, ...similar.filter((s) => !chosen.has(s.key))] };
}

function candidateText(key: string, records: IncidentRecord[]): string {
  const r = records.find((i) => i.issueKey === key);
  const text = r ? `${r.summary}\n${r.description}\nRoot cause: ${r.rootCause ?? 'unknown'}` : '';
  return guardUntrusted(text, `issue ${key}`).wrapped;
}

function isRerankItem(value: unknown): value is RerankItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && typeof item.reason === 'string';
}
