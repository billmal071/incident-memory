export interface Bm25Score {
  score: number;
  matched: string[];
}

const K1 = 1.2;
const B = 0.75;

export function bm25(queryTokens: string[], docs: string[][]): Bm25Score[] {
  if (docs.length === 0) return [];
  const terms = [...new Set(queryTokens)];
  const avgLength = docs.reduce((sum, d) => sum + d.length, 0) / docs.length || 1;
  const idf = new Map(terms.map((t) => [t, inverseDocumentFrequency(t, docs)]));

  return docs.map((doc) => {
    const counts = termCounts(doc);
    let score = 0;
    const matched: string[] = [];
    for (const term of terms) {
      const tf = counts.get(term) ?? 0;
      if (tf === 0) continue;
      matched.push(term);
      score += (idf.get(term) ?? 0) * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * doc.length) / avgLength)));
    }
    return { score, matched };
  });
}

function inverseDocumentFrequency(term: string, docs: string[][]): number {
  const df = docs.filter((d) => d.includes(term)).length;
  return Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
}

function termCounts(doc: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of doc) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}
