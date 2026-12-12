import { findSuspectChanges } from './changes';
import type { GraphDeploymentObject, GraphPort, GraphRejection } from './ports';
import type { ChangeRecord, ChangeType, IncidentRecord } from './types';

export const DEPLOYMENT_OBJECT_TYPE = 'atlassian:deployment';
export const MAX_OBJECTS_PER_CALL = 100;
const MAX_ASSOCIATIONS = 500;
const SUSPECTS_PER_INCIDENT = 3;
const MAX_FAILURE_LENGTH = 300;
const INGESTED: ReadonlySet<ChangeType> = new Set(['deploy', 'config']);

export interface GraphSyncInput {
  connectionId: string;
  changes: ChangeRecord[];
  incidents: IncidentRecord[];
  siteUrl: string;
  now: string;
}

export interface SkippedChange {
  id: string;
  reason: string;
}

export interface GraphSyncReport {
  connectionId: string;
  sent: number;
  accepted: number;
  rejected: GraphRejection[];
  skipped: SkippedChange[];
  failedBatches: Array<{ ids: string[]; error: string }>;
  firstFailure: string | null;
  linkedIncidents: number;
}

export interface GraphObjectOptions {
  siteUrl: string;
  now: string;
}

export function toGraphObjects(changes: ChangeRecord[], links: Map<string, string[]>, options: GraphObjectOptions) {
  const objects: GraphDeploymentObject[] = [];
  const skipped: SkippedChange[] = [];
  const seenIds = new Set<string>();
  const sequenceOwners = new Map<string, string>();
  const version = Date.parse(options.now);

  for (const change of changes) {
    if (!INGESTED.has(change.type)) {
      skipped.push({ id: change.id, reason: `${change.type} records are not ingested: they carry no repository or file list` });
      continue;
    }
    const atMs = Date.parse(change.at);
    if (Number.isNaN(atMs)) {
      skipped.push({ id: change.id, reason: `time "${change.at}" is not a valid ISO date` });
      continue;
    }
    if (seenIds.has(change.id)) {
      skipped.push({ id: change.id, reason: 'duplicate id' });
      continue;
    }
    const pipelineId = `${change.service}:${change.type}`;
    const sequence = Math.floor(atMs / 1000);
    const owner = sequenceOwners.get(`${pipelineId}#${sequence}`);
    if (owner) {
      skipped.push({ id: change.id, reason: `another change on pipeline ${pipelineId} has the same second (${owner})` });
      continue;
    }
    seenIds.add(change.id);
    sequenceOwners.set(`${pipelineId}#${sequence}`, change.id);

    const at = new Date(atMs).toISOString();
    const url = change.url ?? serviceIncidentsUrl(options.siteUrl, change.service);
    const issueKeys = (links.get(change.id) ?? []).slice(0, MAX_ASSOCIATIONS);
    objects.push({
      schemaVersion: '2.0',
      id: change.id,
      updateSequenceNumber: version,
      displayName: change.title,
      description: `${change.diffSummary ?? change.title} (${change.type} by ${change.author})`,
      url,
      createdAt: at,
      lastUpdatedAt: at,
      permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
      ...(issueKeys.length > 0
        ? { associations: { updateSequenceNumber: version, lastUpdatedAt: options.now, set: [{ associationType: 'issueIdOrKeys' as const, values: issueKeys }] } }
        : {}),
      'atlassian:deployment': {
        deploymentSequenceNumber: sequence,
        label: change.ref,
        state: 'SUCCESSFUL',
        pipeline: { id: pipelineId, displayName: `${change.service} ${change.type === 'config' ? 'config changes' : 'deploys'}`, url },
        environment: { id: 'production', displayName: 'Production', type: 'PRODUCTION' },
      },
    });
  }
  return { objects, skipped };
}

export function suspectLinks(incidents: IncidentRecord[], changes: ChangeRecord[]): Map<string, string[]> {
  const links = new Map<string, string[]>();
  for (const incident of incidents) {
    const suspects = findSuspectChanges({ service: incident.service, startedAt: incident.createdAt }, changes, { limit: SUSPECTS_PER_INCIDENT });
    for (const suspect of suspects) links.set(suspect.id, [...(links.get(suspect.id) ?? []), incident.issueKey]);
  }
  return links;
}

export async function syncChangesToGraph(graph: GraphPort, input: GraphSyncInput): Promise<GraphSyncReport> {
  const links = suspectLinks(input.incidents, input.changes);
  const { objects, skipped } = toGraphObjects(input.changes, links, { siteUrl: input.siteUrl, now: input.now });
  const report: GraphSyncReport = {
    connectionId: input.connectionId,
    sent: objects.length,
    accepted: 0,
    rejected: [],
    skipped,
    failedBatches: [],
    firstFailure: null,
    linkedIncidents: new Set(objects.flatMap((o) => o.associations?.set[0]?.values ?? [])).size,
  };

  for (let start = 0; start < objects.length; start += MAX_OBJECTS_PER_CALL) {
    const batch = objects.slice(start, start + MAX_OBJECTS_PER_CALL);
    const ids = batch.map((o) => o.id);
    try {
      const result = await graph.setObjects(input.connectionId, batch);
      if (!result.ok) {
        report.failedBatches.push({ ids, error: describeGraphFailure(result.error) });
        continue;
      }
      report.accepted += result.accepted;
      report.rejected.push(...result.rejected);
    } catch (error) {
      report.failedBatches.push({ ids, error: describeGraphFailure(error) });
    }
  }
  const firstRejection = report.rejected[0];
  report.firstFailure =
    report.failedBatches[0]?.error ?? (firstRejection ? describeGraphFailure(`${firstRejection.id} rejected: ${firstRejection.errors.join('; ')}`) : null);
  return report;
}

export function describeGraphFailure(error: unknown): string {
  return truncate(redactSecrets(failureText(error)).replace(/\s+/g, ' ').trim());
}

function failureText(error: unknown): string {
  if (error === undefined || error === null) return 'unknown error';
  if (typeof error === 'string') return error;
  if (typeof error !== 'object') return String(error);
  const fields = error as Record<string, unknown>;
  const response = fields.response as Record<string, unknown> | undefined;
  const status = fields.status ?? response?.status;
  const httpStatus = typeof status === 'number' ? `HTTP ${status}` : '';

  if (error instanceof Error) {
    const details = fields.details as Record<string, unknown> | undefined;
    const cause = details?.cause ?? (error.cause instanceof Error ? error.cause.message : error.cause);
    const body = fields.responseBody ?? fields.body;
    return [
      `${error.name}${httpStatus ? ` (${httpStatus})` : ''}: ${error.message}`,
      typeof cause === 'string' && cause ? ` (cause: ${cause})` : '',
      body === undefined || body === null ? '' : ` ${typeof body === 'string' ? body : safeJson(body)}`,
    ].join('');
  }
  if (httpStatus) {
    const statusText = typeof fields.statusText === 'string' && fields.statusText ? ` ${fields.statusText}` : '';
    const body = fields.message ?? fields.body;
    const bodyText = body === undefined || body === null ? '' : `: ${typeof body === 'string' ? body : safeJson(body)}`;
    return `${httpStatus}${statusText}${bodyText}`;
  }
  return typeof fields.message === 'string' ? fields.message : safeJson(error);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function redactSecrets(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
    .replace(/\beyJ[\w-]*\.[\w-]+\.[\w-]*/g, '[redacted]')
    .replace(/((?:access_?token|refresh_?token|id_?token|token|client_?secret|secret|password|api_?key)"?\s*[:=]\s*"?)[^"\s,&}]+/gi, '$1[redacted]');
}

function truncate(text: string): string {
  return text.length <= MAX_FAILURE_LENGTH ? text : `${text.slice(0, MAX_FAILURE_LENGTH - 1)}…`;
}

function serviceIncidentsUrl(siteUrl: string, service: string): string {
  const jql = `labels = "incident" AND labels = "service-${service}"`;
  return `${siteUrl.replace(/\/+$/, '')}/issues/?jql=${encodeURIComponent(jql)}`;
}
