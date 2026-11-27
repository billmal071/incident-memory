export interface IssueComment {
  id: string;
  author: string;
  createdAt: string;
  body: string;
}

export interface IncidentRecord {
  issueKey: string;
  summary: string;
  description: string;
  service: string;
  createdAt: string;
  resolvedAt: string | null;
  comments: IssueComment[];
  rootCause?: string;
  resolution?: string;
  runbookIds: string[];
  changeIds: string[];
}

export interface RunbookRecord {
  pageId: string;
  title: string;
  labels: string[];
  body: string;
  url?: string;
}

export type ChangeType = 'deploy' | 'commit' | 'pr' | 'config';

export interface ChangeRecord {
  id: string;
  type: ChangeType;
  service: string;
  ref: string;
  title: string;
  author: string;
  at: string;
  url?: string;
  diffSummary?: string;
}

export interface NewIncident {
  issueKey: string;
  summary: string;
  description: string;
  service: string;
  startedAt: string;
}

export interface SimilarIncident {
  key: string;
  score: number;
  why: string;
}

export interface RunbookMatch {
  pageId: string;
  title: string;
  score: number;
  why: string;
}

export interface SuspectChange {
  id: string;
  title: string;
  minutesBefore: number;
  why: string;
}

export interface Hypothesis {
  text: string;
  confidence: number;
  citations: string[];
}

export interface FirstAction {
  text: string;
  citations: string[];
}

export interface DroppedCounts {
  uncited: number;
  unknownCitation: number;
  malformed: number;
}

export type InvestigationMode = 'llm' | 'retrieval-only';

export interface Investigation {
  issueKey: string;
  createdAt: string;
  similar: SimilarIncident[];
  runbooks: RunbookMatch[];
  changes: SuspectChange[];
  hypotheses: Hypothesis[];
  firstActions: FirstAction[];
  dropped: DroppedCounts;
  mode: InvestigationMode;
  fallbackReason?: string;
  rerank: 'llm' | 'bm25';
  rerankError?: string;
  model: string | null;
  promptVersion: string;
  latencyMs: number;
}
