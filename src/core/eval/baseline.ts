import { tokenize } from '../text.ts';

export interface KeywordDoc {
  id: string;
  text: string;
  order: number;
}

interface Match {
  id: string;
  order: number;
  overlap: number;
}

function matches(query: string, docs: KeywordDoc[]): Match[] {
  const terms = new Set(tokenize(query));
  return docs
    .map((d) => {
      const docTerms = new Set(tokenize(d.text));
      return { id: d.id, order: d.order, overlap: [...terms].filter((t) => docTerms.has(t)).length };
    })
    .filter((m) => m.overlap > 0);
}

const newestFirst = (a: Match, b: Match) => b.order - a.order || a.id.localeCompare(b.id);

export function keywordAny(query: string, docs: KeywordDoc[]): string[] {
  return matches(query, docs).sort(newestFirst).map((m) => m.id);
}

export function keywordOverlap(query: string, docs: KeywordDoc[]): string[] {
  return matches(query, docs)
    .sort((a, b) => b.overlap - a.overlap || newestFirst(a, b))
    .map((m) => m.id);
}
