import type { ChangeRecord, IncidentRecord, IssueComment, RunbookRecord } from './types.ts';

export interface IncidentSearch {
  resolvedOnly?: boolean;
  maxResults?: number;
}

export interface JiraPort {
  searchIncidents(query: IncidentSearch): Promise<IncidentRecord[]>;
  getIncident(issueKey: string): Promise<IncidentRecord | null>;
  getComments(issueKey: string): Promise<IssueComment[]>;
}

export interface RunbookSearch {
  label?: string;
}

export interface ConfluencePort {
  searchRunbooks(query: RunbookSearch): Promise<RunbookRecord[]>;
  getRunbook(pageId: string): Promise<RunbookRecord | null>;
}

export interface ChangeQuery {
  service: string;
  from: string;
  to: string;
}

export interface ChangesPort {
  query(query: ChangeQuery): Promise<ChangeRecord[]>;
}

export interface LlmRequest {
  system: string;
  prompt: string;
}

export interface LlmPort {
  readonly model: string;
  completeJson(request: LlmRequest): Promise<string>;
}

export interface StorePort {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface Ports {
  jira: JiraPort;
  confluence: ConfluencePort;
  changes: ChangesPort;
  llm?: LlmPort;
  store: StorePort;
}

export class FakeJira implements JiraPort {
  private readonly incidents: IncidentRecord[];

  constructor(incidents: IncidentRecord[]) {
    this.incidents = incidents;
  }

  async searchIncidents(query: IncidentSearch): Promise<IncidentRecord[]> {
    const matching = this.incidents.filter((i) => !query.resolvedOnly || i.resolvedAt !== null);
    return matching.slice(0, query.maxResults ?? matching.length);
  }

  async getIncident(issueKey: string): Promise<IncidentRecord | null> {
    return this.incidents.find((i) => i.issueKey === issueKey) ?? null;
  }

  async getComments(issueKey: string): Promise<IssueComment[]> {
    return (await this.getIncident(issueKey))?.comments ?? [];
  }
}

export class FakeConfluence implements ConfluencePort {
  private readonly pages: RunbookRecord[];

  constructor(pages: RunbookRecord[]) {
    this.pages = pages;
  }

  async searchRunbooks(query: RunbookSearch): Promise<RunbookRecord[]> {
    return this.pages.filter((p) => !query.label || p.labels.includes(query.label));
  }

  async getRunbook(pageId: string): Promise<RunbookRecord | null> {
    return this.pages.find((p) => p.pageId === pageId) ?? null;
  }
}

export class FakeChanges implements ChangesPort {
  private readonly changes: ChangeRecord[];

  constructor(changes: ChangeRecord[]) {
    this.changes = changes;
  }

  async query(query: ChangeQuery): Promise<ChangeRecord[]> {
    const from = Date.parse(query.from);
    const to = Date.parse(query.to);
    return this.changes.filter((c) => {
      const at = Date.parse(c.at);
      return c.service === query.service && at >= from && at <= to;
    });
  }
}

export class FakeLlm implements LlmPort {
  readonly model = 'fake-llm';
  readonly requests: LlmRequest[] = [];
  private readonly reply: (request: LlmRequest) => string | Promise<string>;

  constructor(reply: (request: LlmRequest) => string | Promise<string>) {
    this.reply = reply;
  }

  async completeJson(request: LlmRequest): Promise<string> {
    this.requests.push(request);
    return this.reply(request);
  }
}

export class FakeStore implements StorePort {
  private readonly values = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.values.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}
