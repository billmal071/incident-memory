import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';
import type { Object as GraphObject } from '@forge/teamwork-graph/out/types';
import { DEPLOYMENT_OBJECT_TYPE, describeGraphFailure, MAX_OBJECTS_PER_CALL, syncChangesToGraph, type GraphSyncReport } from '../core/graph';
import type { GraphDeploymentObject, GraphPort, GraphWriteResult } from '../core/ports';
import { readJson } from './http';
import { ForgeJira, jiraAs, type Principal } from './jira';
import { listAllChanges } from './storage';

export const CONNECTION_KEY = 'graph:connection';

interface Connection {
  connectionId: string;
  name: string;
}

export interface ConnectionChangeRequest {
  action?: unknown;
  connectionId?: unknown;
  name?: unknown;
}

export class ForgeGraph implements GraphPort {
  async setObjects(connectionId: string, objects: GraphDeploymentObject[]): Promise<GraphWriteResult> {
    const response = await graph.setObjects({ connectionId, objects: objects as unknown as GraphObject[] });
    if (!response.success) return { ok: false, error: describeGraphFailure(response.originalError ?? response.error ?? 'Teamwork Graph ingestion failed') };
    return {
      ok: true,
      accepted: response.results?.accepted?.length ?? 0,
      rejected: (response.results?.rejected ?? []).map((r) => ({
        id: Object.values(r.key.entityId).join('/'),
        errors: r.errors.map((e) => `${e.key}: ${e.message}`),
      })),
    };
  }

  async deleteObjects(connectionId: string, objectType: string, ids: string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += MAX_OBJECTS_PER_CALL) {
      const externalIds = ids.slice(start, start + MAX_OBJECTS_PER_CALL);
      const response = await graph.deleteObjectsByExternalId({ connectionId, objectType, externalIds });
      if (!response.success) throw new Error(`Teamwork Graph delete failed: ${response.error ?? 'unknown error'}`);
    }
  }
}

export async function onConnectionChange(request: ConnectionChangeRequest): Promise<{ success: boolean; message: string }> {
  const connectionId = typeof request.connectionId === 'string' ? request.connectionId.trim() : '';
  if (!connectionId) return { success: false, message: 'connectionId is missing' };

  if (request.action === 'DELETED') {
    const stored = await kvs.get<Connection>(CONNECTION_KEY);
    if (stored?.connectionId === connectionId) await kvs.delete(CONNECTION_KEY);
    return { success: true, message: `Connection ${connectionId} removed.` };
  }
  if (request.action !== 'CREATED' && request.action !== 'UPDATED') return { success: false, message: `Unknown action ${String(request.action)}` };

  const connection: Connection = { connectionId, name: typeof request.name === 'string' ? request.name : '' };
  await kvs.set(CONNECTION_KEY, connection);
  try {
    const report = await syncChanges(connectionId, 'app');
    return { success: true, message: summarise(report) };
  } catch (error) {
    return { success: true, message: `Connection saved, but ingestion failed: ${(error as Error).message}` };
  }
}

export async function syncIfConnected(principal: Principal): Promise<GraphSyncReport | null> {
  const connection = await kvs.get<Connection>(CONNECTION_KEY);
  return connection ? syncChanges(connection.connectionId, principal) : null;
}

export async function removeFromGraph(ids: string[]): Promise<number> {
  const connection = await kvs.get<Connection>(CONNECTION_KEY);
  if (!connection) return 0;
  await new ForgeGraph().deleteObjects(connection.connectionId, DEPLOYMENT_OBJECT_TYPE, ids);
  return ids.length;
}

export function graphAfterLoad(): Promise<string | null> {
  return graphOutcome(async () => {
    const report = await syncIfConnected('user');
    return report ? summarise(report) : null;
  });
}

export function graphAfterRemove(ids: string[]): Promise<string | null> {
  return graphOutcome(async () => {
    const removed = await removeFromGraph(ids);
    return removed > 0 ? `Removed ${removed} demo deployments from the Teamwork Graph.` : null;
  });
}

async function graphOutcome(work: () => Promise<string | null>): Promise<string | null> {
  try {
    return await work();
  } catch (error) {
    return `Teamwork Graph update failed: ${(error as Error).message}`;
  }
}

export function summarise(report: GraphSyncReport): string {
  return `Sent ${report.sent} deployments to the Teamwork Graph: ${report.accepted} accepted, ${report.rejected.length} rejected, ${report.skipped.length} skipped, ${report.failedBatches.length} failed batches.${report.firstFailure ? ` First failure: ${report.firstFailure}` : ''}`;
}

async function syncChanges(connectionId: string, principal: Principal): Promise<GraphSyncReport> {
  const changes = await listAllChanges();
  // The app principal can see issues the admin cannot (issue security levels, private projects), and graph objects
  // are visible to the whole workspace. So an app-run sync sends deployments with no incident links. A user-run
  // sync reads only what that user may see.
  const incidents = principal === 'app' ? [] : await new ForgeJira(principal).searchIncidents({});
  const siteUrl = await baseUrl(principal);
  return syncChangesToGraph(new ForgeGraph(), { connectionId, changes, incidents, siteUrl, now: new Date().toISOString() });
}

async function baseUrl(principal: Principal): Promise<string> {
  const info = await readJson<{ baseUrl?: string }>(
    await jiraAs(principal).requestJira(route`/rest/api/3/serverInfo`, { headers: { Accept: 'application/json' } }),
    'Jira server info',
  );
  if (!info.baseUrl) throw new Error('Jira server info has no baseUrl');
  return info.baseUrl;
}
