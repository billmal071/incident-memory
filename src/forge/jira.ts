import api, { route } from '@forge/api';
import type { IncidentSearch, JiraPort } from '../core/ports';
import type { IncidentRecord, IssueComment } from '../core/types';
import { isoOrNull, readJson } from './http';
import { adfToText } from './text';

export const INCIDENT_JQL = 'labels = "incident"';
export const SERVICE_LABEL_PREFIX = 'service-';
const FIELDS = ['summary', 'description', 'created', 'resolutiondate', 'labels', 'components', 'comment'];
const PAGE_SIZE = 100;
const DEFAULT_MAX = 300;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

interface JiraComment {
  id: string;
  author?: { displayName?: string };
  created: string;
  body: unknown;
}

interface JiraIssue {
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    created?: string;
    resolutiondate?: string | null;
    labels?: string[];
    components?: Array<{ name: string }>;
    comment?: { comments?: JiraComment[] };
  };
}

interface SearchPage {
  issues?: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export function assertIssueKey(key: string): string {
  if (!ISSUE_KEY.test(key)) throw new Error(`"${key}" is not a Jira issue key`);
  return key;
}

export type Principal = 'user' | 'app';

export function jiraAs(principal: Principal) {
  return principal === 'app' ? api.asApp() : api.asUser();
}

export class ForgeJira implements JiraPort {
  private readonly principal: Principal;

  constructor(principal: Principal = 'user') {
    this.principal = principal;
  }

  async searchIncidents(query: IncidentSearch): Promise<IncidentRecord[]> {
    const max = query.maxResults ?? DEFAULT_MAX;
    const jql = `(${INCIDENT_JQL})${query.resolvedOnly ? ' AND statusCategory = Done' : ''} ORDER BY created DESC`;
    const records: IncidentRecord[] = [];
    let nextPageToken: string | undefined;
    do {
      const body = { jql, maxResults: Math.min(PAGE_SIZE, max - records.length), fields: FIELDS, ...(nextPageToken ? { nextPageToken } : {}) };
      const response = await jiraAs(this.principal).requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const page = await readJson<SearchPage>(response, 'Jira search');
      records.push(...(page.issues ?? []).map(toIncident));
      nextPageToken = page.isLast === false ? page.nextPageToken : undefined;
    } while (nextPageToken && records.length < max);
    return records;
  }

  async getIncident(issueKey: string): Promise<IncidentRecord | null> {
    const response = await jiraAs(this.principal)
      .requestJira(route`/rest/api/3/issue/${assertIssueKey(issueKey)}?fields=${FIELDS.join(',')}`, { headers: { Accept: 'application/json' } });
    if (response.status === 404) return null;
    return toIncident(await readJson<JiraIssue>(response, 'Jira issue'));
  }

  async getComments(issueKey: string): Promise<IssueComment[]> {
    const response = await jiraAs(this.principal)
      .requestJira(route`/rest/api/3/issue/${assertIssueKey(issueKey)}/comment?orderBy=created&maxResults=100`, { headers: { Accept: 'application/json' } });
    const page = await readJson<{ comments?: JiraComment[] }>(response, 'Jira comments');
    return (page.comments ?? []).map(toComment);
  }
}

function toIncident(issue: JiraIssue): IncidentRecord {
  const f = issue.fields;
  const comments = (f.comment?.comments ?? []).map(toComment);
  const rootCause = prefixed(comments, /^root cause:\s*/i);
  const resolution = prefixed(comments, /^resolution:\s*/i);
  return {
    issueKey: issue.key,
    summary: f.summary ?? '',
    description: adfToText(f.description),
    service: serviceOf(f.labels ?? [], f.components ?? []),
    createdAt: isoOrNull(f.created) ?? '',
    resolvedAt: isoOrNull(f.resolutiondate),
    comments,
    ...(rootCause ? { rootCause } : {}),
    ...(resolution ? { resolution } : {}),
    runbookIds: [],
    changeIds: [],
  };
}

function toComment(c: JiraComment): IssueComment {
  return { id: c.id, author: c.author?.displayName ?? '', createdAt: isoOrNull(c.created) ?? '', body: adfToText(c.body) };
}

function serviceOf(labels: string[], components: Array<{ name: string }>): string {
  const label = labels.find((l) => l.startsWith(SERVICE_LABEL_PREFIX));
  return label ? label.slice(SERVICE_LABEL_PREFIX.length) : (components[0]?.name ?? '');
}

function prefixed(comments: IssueComment[], prefix: RegExp): string | undefined {
  const found = comments.find((c) => prefix.test(c.body));
  return found?.body.replace(prefix, '');
}
