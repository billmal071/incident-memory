import api, { route } from '@forge/api';
import type { ConfluencePort, RunbookSearch } from '../core/ports';
import type { RunbookRecord } from '../core/types';
import { readJson } from './http';
import { storageToText } from './text';

const EXPAND = 'body.storage,metadata.labels';
const SEARCH_LIMIT = 50;
const LABEL = /^[a-z0-9_-]+$/i;
const PAGE_ID = /^\d+$/;

interface ContentPage {
  id: string;
  title: string;
  body?: { storage?: { value?: string } };
  metadata?: { labels?: { results?: Array<{ name: string }> } };
  _links?: { webui?: string; base?: string };
}

export class ForgeConfluence implements ConfluencePort {
  async searchRunbooks(query: RunbookSearch): Promise<RunbookRecord[]> {
    const label = query.label ?? 'runbook';
    if (!LABEL.test(label)) throw new Error(`"${label}" is not a Confluence label`);
    const cql = `type = page AND label = "${label}"`;
    const response = await api
      .asUser()
      .requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&expand=${EXPAND}&limit=${SEARCH_LIMIT}`, { headers: { Accept: 'application/json' } });
    const result = await readJson<{ results?: ContentPage[]; _links?: { base?: string } }>(response, 'Confluence search');
    return (result.results ?? []).map((p) => toRunbook(p, result._links?.base));
  }

  async getRunbook(pageId: string): Promise<RunbookRecord | null> {
    if (!PAGE_ID.test(pageId)) throw new Error(`"${pageId}" is not a Confluence page id`);
    const response = await api.asUser().requestConfluence(route`/wiki/rest/api/content/${pageId}?expand=${EXPAND}`, { headers: { Accept: 'application/json' } });
    if (response.status === 404) return null;
    const page = await readJson<ContentPage>(response, 'Confluence page');
    return toRunbook(page, page._links?.base);
  }
}

function toRunbook(page: ContentPage, base: string | undefined): RunbookRecord {
  const webui = page._links?.webui;
  return {
    pageId: page.id,
    title: page.title,
    labels: (page.metadata?.labels?.results ?? []).map((l) => l.name),
    body: storageToText(page.body?.storage?.value ?? ''),
    ...(webui ? { url: `${base ?? ''}${webui}` } : {}),
  };
}
