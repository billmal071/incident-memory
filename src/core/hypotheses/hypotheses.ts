import { sanitizeInline, validateLlmOutput } from '../validate';

// Pure, deterministic INVESTIGATE logic. No LLM, no I/O. Every hypothesis is built from the
// retrieved evidence only, and every evidence item and next step must pass the citation validator.

export type Confidence = 'high' | 'medium' | 'low';
export type EvidenceKind = 'incident' | 'runbook' | 'change';

export interface InvestigateIncident {
  key: string;
  summary: string;
  description: string;
  comments: string[];
}

export interface SimilarInput {
  key: string;
  summary: string;
  rootCause?: string;
  resolution?: string;
}

export interface RunbookInput {
  id: string;
  title: string;
  body: string;
}

export interface ChangeInput {
  id: string;
  title: string;
  type?: string;
  minutesBefore: number;
}

export interface InvestigateInput {
  incident: InvestigateIncident;
  /** Ranked, best first. The order is used as a tie-break. */
  similar: SimilarInput[];
  runbooks: RunbookInput[];
  changes: ChangeInput[];
}

export interface Evidence {
  kind: EvidenceKind;
  citation: string;
  text: string;
}

export interface NextStep {
  text: string;
  citation: string;
}

export interface InvestigationHypothesis {
  title: string;
  confidence: Confidence;
  /** Which confidence rule fired, in plain words. */
  confidenceReason: string;
  evidence: Evidence[];
  nextSteps: NextStep[];
}

export interface DroppedEvidence {
  uncited: number;
  unknownCitation: number;
  malformed: number;
}

export type InvestigateResult =
  | { status: 'ok'; hypotheses: InvestigationHypothesis[]; dropped: DroppedEvidence }
  | { status: 'insufficient-evidence'; message: string; hypotheses: []; dropped: DroppedEvidence };

export const MAX_HYPOTHESES = 3;
export const HIGH_CONFIDENCE_MINUTES = 60;
const MAX_CHANGE_EVIDENCE = 2;
const MAX_SIMILAR_EVIDENCE = 3;
const MAX_RUNBOOKS = 2;
const MAX_STEPS_PER_RUNBOOK = 5;
const TEXT_CAP = 240;

type Category = 'release' | 'migration' | 'config' | 'certificate' | 'capacity' | 'cache';

const CATEGORIES: { id: Category; label: string; pattern: RegExp }[] = [
  { id: 'release', label: 'A release or deploy', pattern: /\b(release[sd]?|deploy(?:s|ed|ing|ment|ments)?|rollout|rolled out|new build|version \d)/i },
  { id: 'migration', label: 'A schema migration', pattern: /\b(migrations?|schema|index(?:es)?)\b/i },
  { id: 'config', label: 'A configuration change', pattern: /\b(config(?:uration)?|environment variable|env var|feature flag)\b/i },
  { id: 'certificate', label: 'An expired or invalid certificate', pattern: /\b(certificates?|certs?|tls|expired)\b/i },
  { id: 'capacity', label: 'Resource or connection exhaustion', pattern: /\b(connections?|capacity|disk|memory|saturat\w*|exhaust\w*)\b/i },
  { id: 'cache', label: 'A cache problem', pattern: /\b(cache[sd]?|ttl|stampede)\b/i },
];

function categoriesOf(text: string): Category[] {
  return CATEGORIES.filter((c) => c.pattern.test(text)).map((c) => c.id);
}

function changeCategories(change: ChangeInput): Category[] {
  const found = new Set<Category>(categoriesOf(change.title));
  if (change.type === 'deploy') found.add('release');
  if (change.type === 'config') found.add('config');
  return CATEGORIES.map((c) => c.id).filter((id) => found.has(id));
}

interface Group {
  label: string;
  category: Category | null;
  similar: { item: SimilarInput; index: number }[];
  changes: ChangeInput[];
}

export const cap = (text: string) => (text.length > TEXT_CAP ? `${text.slice(0, TEXT_CAP - 1)}…` : text);
const clean = (text: string | undefined) => sanitizeInline(text);

function buildGroups(input: InvestigateInput): Group[] {
  const groups = new Map<string, Group>();
  for (const c of CATEGORIES) groups.set(c.id, { label: c.label, category: c.id, similar: [], changes: [] });
  const other = (key: string, label: string): Group => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { label, category: null, similar: [], changes: [] }));
    return g;
  };

  input.similar.forEach((item, index) => {
    const cause = clean(item.rootCause);
    if (!cause) return; // no root cause text, nothing to learn from
    const cats = categoriesOf(cause);
    if (cats.length === 0) other(`incident:${item.key}`, `Same cause as ${item.key}`).similar.push({ item, index });
    // First matching category only, so one piece of evidence supports one hypothesis.
    for (const cat of cats.slice(0, 1)) groups.get(cat)!.similar.push({ item, index });
  });

  for (const change of input.changes) {
    if (!Number.isFinite(change.minutesBefore) || change.minutesBefore < 0) continue; // after the incident started
    const cats = changeCategories(change);
    if (cats.length === 0) other(`change:${change.id}`, `Recent change ${change.id}`).changes.push(change);
    for (const cat of cats.slice(0, 1)) groups.get(cat)!.changes.push(change);
  }

  return [...groups.values()].filter((g) => g.similar.length > 0 || g.changes.length > 0);
}

export function runbookSteps(body: string): string[] {
  return body
    .split('\n')
    .map((line) => /^\s*\d+[.)]\s+(.*\S)\s*$/.exec(line)?.[1])
    .filter((s): s is string => s !== undefined)
    .slice(0, MAX_STEPS_PER_RUNBOOK);
}

/**
 * Transparent confidence rules, applied to evidence that already passed the validator:
 *  - no incident or change evidence: low
 *  - change within 60 min before AND a similar incident with the same kind of root cause: high
 *  - a change, or 2+ similar incidents, or 1 similar incident that the live text also mentions: medium
 *  - otherwise: low
 */
function rate(group: Group, evidence: Evidence[], liveMentionsCategory: boolean): { confidence: Confidence; reason: string } {
  const changes = evidence.filter((e) => e.kind === 'change');
  const incidents = evidence.filter((e) => e.kind === 'incident');
  if (changes.length === 0 && incidents.length === 0) return { confidence: 'low', reason: 'No supporting incident or change evidence.' };

  const closest = Math.min(Infinity, ...group.changes.filter((c) => changes.some((e) => e.citation === c.id)).map((c) => c.minutesBefore));
  if (changes.length > 0 && closest <= HIGH_CONFIDENCE_MINUTES && incidents.length > 0) {
    return { confidence: 'high', reason: `A change landed ${closest} min before the incident and a similar incident had the same kind of root cause.` };
  }
  if (changes.length > 0) return { confidence: 'medium', reason: `A change landed ${closest} min before the incident, but no similar incident with the same kind of root cause confirms the pattern.` };
  if (incidents.length >= 2) return { confidence: 'medium', reason: `${incidents.length} similar incidents had the same kind of root cause, but no recent change is linked.` };
  if (liveMentionsCategory) return { confidence: 'medium', reason: 'One similar incident had this root cause and the live incident text mentions it.' };
  return { confidence: 'low', reason: 'Only one similar incident supports this, with no recent change.' };
}

const LEVEL: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };

interface Built {
  hypothesis: InvestigationHypothesis;
  kinds: number;
  bestSimilar: number;
  closestChange: number;
}

export function investigate(input: InvestigateInput): InvestigateResult {
  // The only ids that may be cited are the ones in the input.
  const allowed = new Set<string>();
  for (const s of input.similar) if (s.key) allowed.add(s.key);
  for (const r of input.runbooks) if (r.id) allowed.add(r.id);
  for (const c of input.changes) if (c.id) allowed.add(c.id);
  const dropped: DroppedEvidence = { uncited: 0, unknownCitation: 0, malformed: 0 };

  // Run candidate items through the citation validator; keep only those it keeps.
  const validate = <T extends { citation: string; text: string }>(items: T[]): T[] => {
    const result = validateLlmOutput({ hypotheses: items.map((i) => ({ text: i.text, confidence: 1, citations: i.citation ? [i.citation] : [] })) }, allowed);
    if (!result.ok) return [];
    dropped.uncited += result.dropped.uncited;
    dropped.unknownCitation += result.dropped.unknownCitation;
    dropped.malformed += result.dropped.malformed;
    const kept = new Set(result.hypotheses.map((h) => `${h.citations[0]}\u0000${h.text}`));
    return items.filter((i) => kept.has(`${i.citation}\u0000${i.text}`));
  };

  const live = [input.incident.summary, input.incident.description, ...input.incident.comments].join('\n');
  const built: Built[] = [];

  for (const group of buildGroups(input)) {
    const candidates: Evidence[] = [
      ...group.changes
        .slice()
        .sort((a, b) => a.minutesBefore - b.minutesBefore || a.id.localeCompare(b.id))
        .slice(0, MAX_CHANGE_EVIDENCE)
        .map((c): Evidence => ({ kind: 'change', citation: c.id, text: cap(`${c.id} "${clean(c.title)}" landed ${c.minutesBefore} min before the incident started.`) })),
      ...group.similar
        .slice(0, MAX_SIMILAR_EVIDENCE)
        .map(({ item }): Evidence => ({ kind: 'incident', citation: item.key, text: cap(`${item.key || 'An incident'} had a similar cause: ${clean(item.rootCause)}`) })),
    ];
    const supporting = validate(candidates);
    if (supporting.length === 0) continue; // no valid evidence: drop the hypothesis

    const category = group.category ? CATEGORIES.find((c) => c.id === group.category)! : null;
    const rated = rate(group, supporting, category ? category.pattern.test(live) : false);

    // Runbooks that talk about this kind of cause supply the next steps and one more evidence item.
    const runbooks = category ? input.runbooks.filter((r) => category.pattern.test(`${r.title}\n${r.body.split('\n')[0] ?? ''}`)).slice(0, MAX_RUNBOOKS) : [];
    const runbookEvidence = validate(runbooks.map((r): Evidence => ({ kind: 'runbook', citation: r.id, text: cap(`Runbook ${r.id} "${clean(r.title)}" covers this kind of cause.`) })));
    const usable = new Set(runbookEvidence.map((e) => e.citation));
    const nextSteps = validate(runbooks.filter((r) => usable.has(r.id)).flatMap((r) => runbookSteps(r.body).map((text) => ({ text: cap(text), citation: r.id }))));

    const changeIds = new Set(supporting.filter((e) => e.kind === 'change').map((e) => e.citation));
    const ids = [...new Set(supporting.map((e) => e.citation))].join(', ');
    built.push({
      hypothesis: {
        title: `${group.label} caused this (${ids})`,
        confidence: rated.confidence,
        confidenceReason: rated.reason,
        evidence: [...supporting, ...runbookEvidence],
        nextSteps,
      },
      kinds: new Set(supporting.map((e) => e.kind)).size,
      bestSimilar: Math.min(Infinity, ...group.similar.map((s) => s.index)),
      closestChange: Math.min(Infinity, ...group.changes.filter((c) => changeIds.has(c.id)).map((c) => c.minutesBefore)),
    });
  }

  // Order: confidence, then evidence kinds, then best similar-incident rank, then closest change.
  built.sort(
    (a, b) =>
      LEVEL[b.hypothesis.confidence] - LEVEL[a.hypothesis.confidence] ||
      b.kinds - a.kinds ||
      a.bestSimilar - b.bestSimilar ||
      a.closestChange - b.closestChange ||
      a.hypothesis.title.localeCompare(b.hypothesis.title),
  );

  const hypotheses = built.slice(0, MAX_HYPOTHESES).map((b) => b.hypothesis);
  if (hypotheses.length === 0) {
    return {
      status: 'insufficient-evidence',
      message: 'Insufficient evidence: no similar incident root cause or recent change could be cited for this incident.',
      hypotheses: [],
      dropped,
    };
  }
  return { status: 'ok', hypotheses, dropped };
}
