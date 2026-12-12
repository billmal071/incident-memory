import { kvs } from '@forge/kvs';
import { CONNECTION_KEY } from './graph';
import { CREATED_PREFIX } from './seed-writer';
import { deleteKeysWithPrefix } from './storage';

export interface UninstallCleanupReport {
  investigationsDeleted: number;
  seedRecordsDeleted: number;
  connectionDeleted: boolean;
}

export async function cleanupBeforeUninstall(pageSize?: number): Promise<UninstallCleanupReport> {
  const connectionDeleted = (await kvs.get(CONNECTION_KEY)) !== undefined;
  if (connectionDeleted) await kvs.delete(CONNECTION_KEY);
  const investigationsDeleted = await deleteKeysWithPrefix('investigation:', pageSize);
  const seedRecordsDeleted = await deleteKeysWithPrefix(CREATED_PREFIX, pageSize);
  return { investigationsDeleted, seedRecordsDeleted, connectionDeleted };
}

export function onPreUninstall(_payload: unknown, _context: unknown): Promise<UninstallCleanupReport> {
  return cleanupBeforeUninstall();
}
