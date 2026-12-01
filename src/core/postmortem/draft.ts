import { sanitizeInline, validateLlmOutput } from '../validate';
import type { DroppedCounts, Hypothesis } from '../types';
import { renderMarkdown } from './markdown';
import type { Claim, PostmortemChange, PostmortemDraft, PostmortemInput, Section, TimelineEntry } from './types';

const TEXT_CAP = 300;
const MINUTE_MS = 60_000;
/** Same 4 hour horizon as the suspect-change search. */
const CHANGE_HORIZON_MINUTES = 240;

/**
 * Drafts a postmortem from retrieved evidence only. No LLM is called and nothing is invented:
 * every claim is built from an input record and carries that record's id, and every claim
 * goes through the same citation validator the investigation uses. Rejected claims are dropped.
 */
export async function draftPostmortem(input: PostmortemInput): Promise<PostmortemDraft> {
  const { incident } = input;
  const allowed = new Set(
    [incident.key, ...input.similar.map((s) => s.key), ...input.runbooks.map((r) => r.pageId), ...input.changes.map((c) => c.id)]
      .map((id) => id.trim())
      .filter((id) => id !== ''),
  );
  const dropped: DroppedCounts = { uncited: 0, unknownCitation: 0, malformed: 0 };

  // Optionally rewords, then asks the validator about one claim. Wording may change, citations may not.
  const check = async <T extends Claim>(section: Section, item: T): Promise<T | null> => {
    const citations = [...new Set(item.citations.map((c) => c.trim()).filter((c) => c !== ''))];
    const text = await reword(input, section, item.text, citations);
    const candidate = { ...item, text, citations };
    const result = validateLlmOutput({ firstActions: [{ text, citations }] }, allowed);
    if (!result.ok) return null;
    dropped.uncited += result.dropped.uncited;
    dropped.unknownCitation += result.dropped.unknownCitation;
    dropped.malformed += result.dropped.malformed;
    return result.firstActions.length === 1 ? candidate : null;
  };

  const validate = async <T extends Claim>(section: Section, items: T[]): Promise<T[]> => {
    const kept: T[] = [];
    for (const item of items) {
      const ok = await check(section, item);
      if (ok) kept.push(ok);
    }
    return kept;
  };

  const summary = await validate('summary', summaryClaims(input));
  const timeline = await validate('timeline', timelineEntries(input));
  const contributingFactors = await validate('contributingFactors', factorClaims(input));
  const hypotheses = await validate('hypotheses', rankHypotheses(input));
  const remediation = await validate('remediation', remediationClaims(input));
  const followUps = await validate('followUps', followUpClaims(input));

  const structure = { issueKey: incident.key, summary, timeline, contributingFactors, hypotheses, remediation, followUps, dropped };
  return { ...structure, markdown: renderMarkdown(structure) };
}

async function reword(input: PostmortemInput, section: Section, text: string, citations: string[]): Promise<string> {
  if (!input.rewrite) return text;
  try {
    const next = await input.rewrite({ section, text, citations });
    return typeof next === 'string' && next.trim() !== '' ? next.trim() : text;
  } catch {
    return text;
  }
}

function summaryClaims({ incident, similar, changes }: PostmortemInput): Claim[] {
  const claims: Claim[] = [{ text: `${incident.key}: ${clean(incident.summary)}`, citations: [incident.key] }];
  const first = suspectChanges(incident.createdAt, changes)[0];
  if (first) {
    claims.push({
      text: `Change ${first.change.id} (${quote(first.change.title)}) was applied ${first.minutes} min before the incident started.`,
      citations: [first.change.id],
    });
  }
  const top = similar[0];
  if (top) claims.push({ text: `The closest past incident is ${top.key}${top.summary ? `: ${clean(top.summary)}` : ''}.`, citations: [top.key] });
  return claims;
}

interface Ordered extends TimelineEntry {
  rank: number;
  order: number;
}

function timelineEntries({ incident, changes }: PostmortemInput): TimelineEntry[] {
  const entries: Ordered[] = [];
  let order = 0;
  for (const c of changes) {
    entries.push({ at: validTime(c.at), text: `Change ${c.id} (${c.type}): ${clean(c.title)}`, citations: [c.id], rank: 0, order: order++ });
  }
  entries.push({ at: validTime(incident.createdAt), text: `${incident.key} opened: ${clean(incident.summary)}`, citations: [incident.key], rank: 1, order: order++ });
  for (const c of incident.comments) {
    entries.push({ at: validTime(c.createdAt), text: `Comment by ${clean(c.author)}: ${clean(c.body)}`, citations: [incident.key], rank: 2, order: order++ });
  }
  // Time first (undated entries last), then changes before the ticket before comments, then input order.
  const time = (e: Ordered) => (e.at === '' ? Number.POSITIVE_INFINITY : Date.parse(e.at));
  return entries
    .sort((a, b) => (time(a) === time(b) ? 0 : time(a) < time(b) ? -1 : 1) || a.rank - b.rank || a.order - b.order)
    .map(({ at, text, citations }) => ({ at, text, citations }));
}

function factorClaims({ incident, similar, changes }: PostmortemInput): Claim[] {
  const claims: Claim[] = suspectChanges(incident.createdAt, changes).map(({ change, minutes }) => ({
    text: `Change ${change.id} (${quote(change.title)}) reached ${change.service || incident.service || 'the service'} ${minutes} min before the incident started.`,
    citations: [change.id],
  }));
  for (const s of similar) {
    if (s.rootCause?.trim()) claims.push({ text: `Past incident ${s.key} had this root cause: ${clean(s.rootCause)}`, citations: [s.key] });
  }
  return claims;
}

function rankHypotheses({ incident, similar, changes }: PostmortemInput): Hypothesis[] {
  const items: Hypothesis[] = [];
  for (const { change, minutes } of suspectChanges(incident.createdAt, changes)) {
    // Closer to the incident start ranks higher; floored so a change inside the window is never zero.
    const confidence = Math.max(0.1, 1 - minutes / CHANGE_HORIZON_MINUTES);
    items.push({ text: `Change ${change.id} (${quote(change.title)}) triggered the incident.`, confidence: round(confidence), citations: [change.id] });
  }
  for (const s of similar) {
    if (!s.rootCause?.trim()) continue;
    items.push({ text: `Same root cause as ${s.key}: ${clean(s.rootCause)}`, confidence: round(Math.min(1, Math.max(0, s.score))), citations: [s.key] });
  }
  // Stable: equal confidence keeps changes before past incidents, then input order.
  return items
    .map((h, i) => ({ h, i }))
    .sort((a, b) => b.h.confidence - a.h.confidence || a.i - b.i)
    .map(({ h }) => h);
}

function remediationClaims({ similar, runbooks }: PostmortemInput): Claim[] {
  const claims: Claim[] = [];
  for (const s of similar) {
    if (s.resolution?.trim()) claims.push({ text: `${s.key} was resolved by: ${clean(s.resolution)}`, citations: [s.key] });
  }
  for (const r of runbooks) claims.push({ text: `Runbook ${r.pageId} (${quote(r.title)}) covers this kind of incident.`, citations: [r.pageId] });
  return claims;
}

function followUpClaims({ incident, similar, runbooks, changes }: PostmortemInput): Claim[] {
  const claims: Claim[] = [];
  for (const { change } of suspectChanges(incident.createdAt, changes)) {
    claims.push({ text: `Confirm whether ${change.id} caused the incident and add a check for it before the next release.`, citations: [change.id] });
  }
  for (const s of similar) {
    if (s.rootCause?.trim() || s.resolution?.trim()) claims.push({ text: `Compare this incident with ${s.key} and record whether it is a repeat.`, citations: [s.key] });
  }
  for (const r of runbooks) claims.push({ text: `Review runbook ${r.pageId} against what happened and update it if it fell short.`, citations: [r.pageId] });
  return claims;
}

/** Changes at or before the incident start and inside the horizon, closest first. */
function suspectChanges(startedAt: string, changes: PostmortemChange[]): { change: PostmortemChange; minutes: number }[] {
  const start = Date.parse(startedAt);
  return changes
    .map((change, i) => ({ change, i, minutes: Math.round((start - Date.parse(change.at)) / MINUTE_MS) }))
    .filter(({ minutes }) => Number.isFinite(minutes) && minutes >= 0 && minutes <= CHANGE_HORIZON_MINUTES)
    .sort((a, b) => a.minutes - b.minutes || a.i - b.i)
    .map(({ change, minutes }) => ({ change, minutes }));
}

function validTime(value: string): string {
  return Number.isNaN(Date.parse(value)) ? '' : new Date(value).toISOString();
}

/** Makes ticket text safe (no fake [ID] citations, links or instruction lines), flattens it and caps its length. */
function clean(text: string): string {
  const flat = sanitizeInline(text);
  return flat.length > TEXT_CAP ? `${flat.slice(0, TEXT_CAP - 1)}…` : flat;
}

function quote(text: string): string {
  return `"${clean(text)}"`;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
