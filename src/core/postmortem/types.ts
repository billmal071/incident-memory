import type { DroppedCounts, Hypothesis } from '../types';

/** A single factual statement plus the ids (issue key, runbook id, change id) that back it. */
export interface Claim {
  text: string;
  citations: string[];
}

export interface TimelineEntry extends Claim {
  /** ISO timestamp, or an empty string when the source has no parseable time. */
  at: string;
}

export interface PostmortemComment {
  id: string;
  author: string;
  createdAt: string;
  body: string;
}

export interface PostmortemIncident {
  key: string;
  summary: string;
  description: string;
  /** When the incident started (Jira created time). */
  createdAt: string;
  service?: string;
  comments: PostmortemComment[];
}

export interface PostmortemSimilar {
  key: string;
  summary?: string;
  /** Ranking score, 0 to 1. The input order is the rank. */
  score: number;
  rootCause?: string;
  resolution?: string;
}

export interface PostmortemRunbook {
  pageId: string;
  title: string;
}

export interface PostmortemChange {
  id: string;
  title: string;
  type: string;
  service?: string;
  at: string;
}

export type Section = 'summary' | 'timeline' | 'contributingFactors' | 'hypotheses' | 'remediation' | 'followUps';

/**
 * Optional later hook (for example an LLM wording pass). It may only change the wording:
 * the citations stay fixed and the reworded claim is validated again.
 */
export type RewriteFn = (claim: Claim & { section: Section }) => Promise<string> | string;

export interface PostmortemInput {
  incident: PostmortemIncident;
  similar: PostmortemSimilar[];
  runbooks: PostmortemRunbook[];
  changes: PostmortemChange[];
  rewrite?: RewriteFn;
}

export interface PostmortemStructure {
  issueKey: string;
  summary: Claim[];
  timeline: TimelineEntry[];
  contributingFactors: Claim[];
  /** Ranked, best first. Confidence is an ordering heuristic, not a probability. */
  hypotheses: Hypothesis[];
  remediation: Claim[];
  followUps: Claim[];
  /** Counts of claims removed by the citation validator (the claims themselves are never shown). */
  dropped: DroppedCounts;
}

export interface PostmortemDraft extends PostmortemStructure {
  markdown: string;
}
