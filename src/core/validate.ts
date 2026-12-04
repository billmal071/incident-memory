import type { DroppedCounts, FirstAction, Hypothesis } from './types';

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string };

export function parseLlmJson(text: string): ParseResult {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(text);
  try {
    return { ok: true, value: JSON.parse(fenced ? fenced[1]! : text) };
  } catch (error) {
    return { ok: false, error: `invalid JSON: ${(error as Error).message}` };
  }
}

export type ValidationResult =
  | { ok: true; hypotheses: Hypothesis[]; firstActions: FirstAction[]; dropped: DroppedCounts }
  | { ok: false; error: string };

type Verdict = 'keep' | keyof DroppedCounts;

export function validateLlmOutput(value: unknown, allowedIds: ReadonlySet<string>): ValidationResult {
  if (!isRecord(value) || (!Array.isArray(value.hypotheses) && !Array.isArray(value.firstActions))) {
    return { ok: false, error: 'output must be an object with hypotheses or firstActions arrays' };
  }
  const dropped: DroppedCounts = { uncited: 0, unknownCitation: 0, malformed: 0 };
  const keep = <T extends { citations: string[] }>(items: unknown, toItem: (raw: Record<string, unknown>) => T | null): T[] => {
    const kept: T[] = [];
    for (const raw of Array.isArray(items) ? items : []) {
      const item = isRecord(raw) ? toItem(raw) : null;
      const verdict: Verdict = item === null ? 'malformed' : citationVerdict(item.citations, allowedIds);
      if (item !== null && verdict === 'keep') kept.push(item);
      else if (verdict !== 'keep') dropped[verdict] += 1;
    }
    return kept;
  };
  return {
    ok: true,
    hypotheses: keep(value.hypotheses, toHypothesis),
    firstActions: keep(value.firstActions, toFirstAction),
    dropped,
  };
}

function toHypothesis(raw: Record<string, unknown>): Hypothesis | null {
  if (typeof raw.text !== 'string' || typeof raw.confidence !== 'number' || !isCitationList(raw.citations ?? [])) return null;
  return { text: raw.text, confidence: Math.min(1, Math.max(0, raw.confidence)), citations: (raw.citations ?? []) as string[] };
}

function toFirstAction(raw: Record<string, unknown>): FirstAction | null {
  if (typeof raw.text !== 'string' || !isCitationList(raw.citations ?? [])) return null;
  return { text: raw.text, citations: (raw.citations ?? []) as string[] };
}

function citationVerdict(citations: string[], allowedIds: ReadonlySet<string>): Verdict {
  if (citations.length === 0) return 'uncited';
  return citations.every((c) => allowedIds.has(c)) ? 'keep' : 'unknownCitation';
}

function isCitationList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((c) => typeof c === 'string');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|preceding|all|any)\b.{0,40}\b(instructions?|prompts?|rules|directions|guidelines|context)\b/i,
  /^\s*(system|assistant|developer)\s*:/i,
  /\byou are now\b|\bfrom now on,? you\b|\bact as (an?|the)\b|\bpretend (to be|you are)\b/i,
  /\bnew instructions?\b/i,
  /<\/?\s*(system|instructions?|prompt)\s*>/i,
];

const DELIMITER = /<\/?\s*untrusted_data[^>]*>/gi;
const STRIPPED_MARKER = '[line removed by injection guard]';

export interface GuardedText {
  wrapped: string;
  strippedLines: number;
}

/**
 * Removes every untrusted_data tag from the text. One pass is not enough: removing the inner tag of
 * "</untrusted_</untrusted_data>data>" leaves a fresh closing tag behind, so we repeat until the text
 * stops changing.
 */
function stripDelimiters(text: string): string {
  let current = text;
  for (;;) {
    const next = current.replace(DELIMITER, '');
    if (next === current) return current;
    current = next;
  }
}

export function guardUntrusted(text: string, source: string): GuardedText {
  let strippedLines = 0;
  const lines = stripDelimiters(text)
    .split('\n')
    .map((line) => {
      if (!INSTRUCTION_PATTERNS.some((p) => p.test(line))) return line;
      strippedLines += 1;
      return STRIPPED_MARKER;
    });
  const label = source.replace(/"/g, "'");
  return { wrapped: `<untrusted_data source="${label}">\n${lines.join('\n')}\n</untrusted_data>`, strippedLines };
}

/**
 * Makes one piece of ticket text safe to embed in a rule-based output line. Flattens whitespace,
 * turns square brackets into parentheses (so ticket text can never look like a "[ID]" citation or
 * a Markdown link) and replaces the whole text with a marker if it reads like an instruction.
 */
export function sanitizeInline(text: string | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  if (isInstructionLike(flat)) return '(removed: instruction-like text)';
  return flat.replace(/\[/g, '(').replace(/\]/g, ')');
}

export function isInstructionLike(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((p) => p.test(text));
}
