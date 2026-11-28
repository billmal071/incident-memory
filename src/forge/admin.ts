import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { loadDemo, removeDemo, type SeedTarget } from '../core/seed/loader';
import { forgePorts } from './actions';
import { makeHandlers } from './handlers';
import { readJson } from './http';
import { ForgeSeedWriter } from './seed-writer';

interface TargetPayload {
  projectKey?: unknown;
  spaceKey?: unknown;
}

function targetOf(payload: TargetPayload): SeedTarget {
  return { projectKey: String(payload.projectKey ?? '').trim(), spaceKey: String(payload.spaceKey ?? '').trim() };
}

async function guarded<T>(work: () => Promise<T>): Promise<{ ok: true; result: T } | { ok: false; error: string }> {
  try {
    return { ok: true, result: await work() };
  } catch (error) {
    // Let the platform show its consent prompt when the user has not yet approved the app's scopes.
    if (/authentication required/i.test((error as Error).message)) throw error;
    return { ok: false, error: (error as Error).message };
  }
}

const resolver = new Resolver();

resolver.define('defaults', () =>
  guarded(async () => {
    const projects = await readJson<{ values?: Array<{ key: string; name: string }> }>(
      await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=50`, { headers: { Accept: 'application/json' } }),
      'Jira projects',
    );
    let spaces: Array<{ key: string; name: string }> = [];
    try {
      const response = await readJson<{ results?: Array<{ key: string; name: string }> }>(
        await api.asUser().requestConfluence(route`/wiki/rest/api/space?limit=50`, { headers: { Accept: 'application/json' } }),
        'Confluence spaces',
      );
      spaces = response.results ?? [];
    } catch {
      spaces = [];
    }
    return { projects: projects.values ?? [], spaces };
  }),
);

resolver.define('load', ({ payload }) => guarded(() => loadDemo(new ForgeSeedWriter(), targetOf(payload as TargetPayload), new Date().toISOString())));

resolver.define('remove', ({ payload }) => guarded(() => removeDemo(new ForgeSeedWriter(), targetOf(payload as TargetPayload), new Date().toISOString())));

resolver.define('selfCheck', ({ payload }) =>
  guarded(async () => {
    const issueKey = String((payload as { issueKey?: unknown }).issueKey ?? '').trim();
    if (!issueKey) throw new Error('Load the demo data first, then run the check on the live incident.');
    const handlers = makeHandlers(forgePorts);
    const [similar, runbooks, changes] = await Promise.all([
      handlers.findSimilarIncidents({ issueKey }),
      handlers.findRunbooks({ issueKey }),
      handlers.findRecentChanges({ issueKey }),
    ]);
    return {
      issueKey,
      similar: similar.ok ? similar.similar.map((s) => `${s.key} (${s.score.toFixed(2)}): ${s.summary}`) : [`error: ${similar.error}`],
      runbooks: runbooks.ok ? runbooks.runbooks.map((r) => `${r.title} (${r.score.toFixed(2)})`) : [`error: ${runbooks.error}`],
      changes: changes.ok ? changes.changes.map((c) => `${c.id}: ${c.title} (${c.minutesBefore} min before)`) : [`error: ${changes.error}`],
    };
  }),
);

export const adminHandler = resolver.getDefinitions();
