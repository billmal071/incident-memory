import api, { route } from '@forge/api';
import type { ChangeRecord } from '../core/types';
import { type CreatedIssue, DEMO_LABEL, type FoundIssue, type IssueDraft, type PageDraft, type SeedPorts } from '../core/seed/loader';
import { readJson } from './http';
import { assertIssueKey } from './jira';
import { changeKey } from './storage';
import { kvs, WhereConditions } from '@forge/kvs';

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };
const PAGE_ID = /^\d+$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const SPACE_KEY = /^~?[A-Za-z0-9_-]{1,255}$/;
export const CREATED_PREFIX = 'seed:created:';

const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

interface IssueType {
  id: string;
  name: string;
  subtask?: boolean;
}

function createdKey(projectKey: string, seedId: string): string {
  if (!PROJECT_KEY.test(projectKey)) throw new Error('Invalid project key');
  return `${CREATED_PREFIX}${projectKey}:${seedId}`;
}

export class ForgeSeedWriter implements SeedPorts {
  private issueType?: Promise<string>;
  private readonly spaceIds = new Map<string, Promise<string>>();

  async findDemoIssues(projectKey: string): Promise<FoundIssue[]> {
    if (!PROJECT_KEY.test(projectKey)) throw new Error('Invalid project key');
    const jql = `project = "${projectKey}" AND labels = "${DEMO_LABEL}"`;
    const found: FoundIssue[] = [];
    let nextPageToken: string | undefined;
    do {
      const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ jql, maxResults: 100, fields: ['labels', 'summary', 'created'], ...(nextPageToken ? { nextPageToken } : {}) }),
      });
      const page = await readJson<{ issues?: Array<{ key: string; fields: { labels?: string[]; summary?: string; created?: string } }>; nextPageToken?: string; isLast?: boolean }>(response, 'Jira search');
      found.push(...(page.issues ?? []).map((i) => ({ key: i.key, labels: i.fields.labels ?? [], ...(i.fields.summary !== undefined ? { summary: i.fields.summary } : {}), ...(i.fields.created ? { createdAt: new Date(i.fields.created).toISOString() } : {}) })));
      nextPageToken = page.nextPageToken;
    } while (nextPageToken);
    return found;
  }

  async createIssue(projectKey: string, draft: IssueDraft, created: (key: string) => Promise<void>): Promise<string> {
    if (!PROJECT_KEY.test(projectKey)) throw new Error('Invalid project key');
    this.issueType ??= this.issueTypeId(projectKey);
    const issueTypeId = await this.issueType;
    // The seed-* marker is added last, so a half-created issue is never mistaken for a finished one.
    const marker = draft.labels.filter((l) => l.startsWith('seed-'));
    const labels = draft.labels.filter((l) => !l.startsWith('seed-'));
    const response = await readJson<{ key: string }>(
      await api.asUser().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          fields: { project: { key: projectKey }, issuetype: { id: issueTypeId }, summary: draft.summary, description: adf(draft.description), labels },
        }),
      }),
      'Jira create issue',
    );
    const key = assertIssueKey(response.key);
    try {
      await created(key);
      for (const comment of draft.comments) {
        await readJson(
          await api.asUser().requestJira(route`/rest/api/3/issue/${key}/comment`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ body: adf(comment) }) }),
          'Jira add comment',
        );
      }
      if (draft.resolved) await this.resolve(key);
      const mark = await api.asUser().requestJira(route`/rest/api/3/issue/${key}`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ update: { labels: marker.map((add) => ({ add })) } }),
      });
      if (!mark.ok) throw new Error(`Jira label update failed: ${mark.status}`);
    } catch (error) {
      await this.deleteIssue(key).catch(() => undefined);
      throw error;
    }
    return key;
  }

  async deleteIssue(key: string): Promise<boolean> {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${assertIssueKey(key)}?deleteSubtasks=true`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error(`Jira delete issue failed: ${response.status}`);
    return response.ok;
  }

  async issueExists(key: string): Promise<boolean> {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${assertIssueKey(key)}?fields=summary`, { headers: { Accept: 'application/json' } });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`Jira issue lookup failed: ${response.status}`);
    return true;
  }

  async rememberIssue(projectKey: string, seedId: string, issue: CreatedIssue): Promise<void> {
    await kvs.set(createdKey(projectKey, seedId), issue);
  }

  async rememberedIssues(projectKey: string): Promise<Map<string, CreatedIssue>> {
    const prefix = createdKey(projectKey, '');
    const found = new Map<string, CreatedIssue>();
    let cursor: string | undefined;
    do {
      let builder = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
      if (cursor) builder = builder.cursor(cursor);
      const page = await builder.getMany<CreatedIssue>();
      for (const row of page.results) found.set(row.key.slice(prefix.length), row.value);
      cursor = page.nextCursor;
    } while (cursor);
    return found;
  }

  async forgetIssue(projectKey: string, seedId: string): Promise<void> {
    await kvs.delete(createdKey(projectKey, seedId));
  }

  async findPage(spaceKey: string, title: string): Promise<string | undefined> {
    if (!SPACE_KEY.test(spaceKey) || /["\\]/.test(title)) throw new Error('Invalid space key or page title');
    const cql = `type = page AND space = "${spaceKey}" AND title = "${title}"`;
    const response = await api.asUser().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=1`, { headers: { Accept: 'application/json' } });
    const result = await readJson<{ results?: Array<{ id: string }> }>(response, 'Confluence page lookup');
    return result.results?.[0]?.id;
  }

  async createPage(spaceKey: string, draft: PageDraft): Promise<string> {
    if (!SPACE_KEY.test(spaceKey)) throw new Error('Invalid space key');
    const lookup = this.spaceIds.get(spaceKey) ?? this.spaceId(spaceKey);
    this.spaceIds.set(spaceKey, lookup);
    const spaceId = await lookup;
    const value = draft.body
      .split('\n')
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('');
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ spaceId, status: 'current', title: draft.title, body: { representation: 'storage', value } }),
    });
    const id = (await readJson<{ id: string }>(response, 'Confluence create page')).id;
    if (!PAGE_ID.test(id)) throw new Error(`Confluence create page returned "${id}", not a page id`);
    if (draft.labels.length === 0) return id;
    try {
      const labelled = await api.asUser().requestConfluence(route`/wiki/rest/api/content/${id}/label`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(draft.labels.map((name) => ({ prefix: 'global', name }))),
      });
      await readJson(labelled, 'Confluence add labels');
    } catch (error) {
      await this.deletePage(id).catch(() => undefined);
      throw error;
    }
    return id;
  }

  async deletePage(pageId: string): Promise<boolean> {
    if (!PAGE_ID.test(pageId)) throw new Error(`"${pageId}" is not a Confluence page id`);
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error(`Confluence delete page failed: ${response.status}`);
    return response.ok;
  }

  async saveChanges(changes: ChangeRecord[]): Promise<void> {
    for (const change of changes) await kvs.set(changeKey(change), change);
  }

  async deleteChangesById(ids: string[]): Promise<number> {
    const wanted = new Set(ids);
    let deleted = 0;
    let cursor: string | undefined;
    do {
      let builder = kvs.query().where('key', WhereConditions.beginsWith('change:')).limit(100);
      if (cursor) builder = builder.cursor(cursor);
      const page = await builder.getMany<ChangeRecord>();
      for (const row of page.results) {
        if (wanted.has(row.value.id)) {
          await kvs.delete(row.key);
          deleted += 1;
        }
      }
      cursor = page.nextCursor;
    } while (cursor);
    return deleted;
  }

  private async spaceId(spaceKey: string): Promise<string> {
    const found = await readJson<{ results?: Array<{ id: string; key: string }> }>(
      await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`, { headers: { Accept: 'application/json' } }),
      'Confluence space lookup',
    );
    const space = (found.results ?? []).find((s) => s.key === spaceKey);
    if (!space) throw new Error(`Confluence space "${spaceKey}" was not found or you cannot see it`);
    return space.id;
  }

  private async issueTypeId(projectKey: string): Promise<string> {
    const project = await readJson<{ issueTypes?: IssueType[] }>(
      await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, { headers: { Accept: 'application/json' } }),
      'Jira project',
    );
    const types = (project.issueTypes ?? []).filter((t) => !t.subtask);
    const chosen = types.find((t) => t.name === 'Task') ?? types[0];
    if (!chosen) throw new Error(`Project ${projectKey} has no usable issue type`);
    return chosen.id;
  }

  private async resolve(key: string): Promise<void> {
    const list = await readJson<{ transitions?: Array<{ id: string; name: string; to?: { statusCategory?: { key?: string } } }> }>(
      await api.asUser().requestJira(route`/rest/api/3/issue/${key}/transitions`, { headers: { Accept: 'application/json' } }),
      'Jira transitions',
    );
    const done = (list.transitions ?? []).find((t) => t.to?.statusCategory?.key === 'done') ?? (list.transitions ?? []).find((t) => /done|resolve|close/i.test(t.name));
    if (!done) throw new Error(`No transition to a done status is available for ${key}`);
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/transitions`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ transition: { id: done.id } }),
    });
    if (!response.ok) throw new Error(`Jira transition failed: ${response.status}`);
  }
}
