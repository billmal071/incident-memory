export function recallAtK(ranked: string[], gold: string[], k: number): number {
  const top = new Set(ranked.slice(0, k));
  return gold.filter((g) => top.has(g)).length / gold.length;
}

export function hitAtK(ranked: string[], gold: string, k: number): number {
  return ranked.slice(0, k).includes(gold) ? 1 : 0;
}

export function mean(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}
