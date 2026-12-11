import { kvs, WhereConditions } from '@forge/kvs';
import type { ChangeQuery, ChangesPort, StorePort } from '../core/ports';
import type { ChangeRecord } from '../core/types';

const KEY = /^(?!\s+$)[a-zA-Z0-9:._\s#-]{1,500}$/;
const PAGE_SIZE = 100;

export function changeKey(change: ChangeRecord): string {
  const key = `change:${change.service}:${change.at}:${change.id}`;
  if (!KEY.test(key)) throw new Error(`"${key}" is not a valid storage key`);
  return key;
}

export async function saveChanges(changes: ChangeRecord[]): Promise<void> {
  for (const change of changes) await kvs.set(changeKey(change), change);
}

async function changesWithPrefix(prefix: string, pageSize: number): Promise<ChangeRecord[]> {
  const found: ChangeRecord[] = [];
  let cursor: string | undefined;
  do {
    let builder = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(pageSize);
    if (cursor) builder = builder.cursor(cursor);
    const page = await builder.getMany<ChangeRecord>();
    found.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor);
  return found;
}

export async function deleteKeysWithPrefix(prefix: string, pageSize = PAGE_SIZE): Promise<number> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    let builder = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(pageSize);
    if (cursor) builder = builder.cursor(cursor);
    const page = await builder.getMany();
    keys.push(...page.results.map((r) => r.key));
    cursor = page.nextCursor;
  } while (cursor);
  for (const key of keys) await kvs.delete(key);
  return keys.length;
}

export function listAllChanges(pageSize = PAGE_SIZE): Promise<ChangeRecord[]> {
  return changesWithPrefix('change:', pageSize);
}

export class KvsChanges implements ChangesPort {
  private readonly pageSize: number;

  constructor(pageSize = PAGE_SIZE) {
    this.pageSize = pageSize;
  }

  async query(query: ChangeQuery): Promise<ChangeRecord[]> {
    const from = Date.parse(query.from);
    const to = Date.parse(query.to);
    const found = await changesWithPrefix(`change:${query.service}:`, this.pageSize);
    return found.filter((c) => c.service === query.service && Date.parse(c.at) >= from && Date.parse(c.at) <= to);
  }
}

export class KvsStore implements StorePort {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }

  async set<T>(key: string, value: T): Promise<void> {
    await kvs.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }
}
