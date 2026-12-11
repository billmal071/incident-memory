import { kvs } from '@forge/kvs';
import { CONNECTION_KEY } from './graph';
import { deleteKeysWithPrefix } from './storage';

export interface UninstallCleanupReport {
  investigationsDeleted: number;
  connectionDeleted: boolean;
}

export async function cleanupBeforeUninstall(pageSize?: number): Promise<UninstallCleanupReport> {
  const connectionDeleted = (await kvs.get(CONNECTION_KEY)) !== undefined;
  if (connectionDeleted) await kvs.delete(CONNECTION_KEY);
  const investigationsDeleted = await deleteKeysWithPrefix('investigation:', pageSize);
  return { investigationsDeleted, connectionDeleted };
}

export function onPreUninstall(_payload: unknown, _context: unknown): Promise<UninstallCleanupReport> {
  return cleanupBeforeUninstall();
}
