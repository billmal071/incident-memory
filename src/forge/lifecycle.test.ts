import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeKvs } from './fakes';

const store = vi.hoisted(() => ({ kvs: null as unknown }));

vi.mock('@forge/kvs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/kvs')>();
  const proxy = new Proxy({}, { get: (_t, prop) => (store.kvs as Record<string | symbol, unknown>)[prop] });
  return { ...actual, kvs: proxy, default: proxy };
});

const { cleanupBeforeUninstall, onPreUninstall } = await import('./lifecycle');

let kvs: FakeKvs;
beforeEach(() => {
  kvs = new FakeKvs();
  store.kvs = kvs;
});

describe('cleanupBeforeUninstall', () => {
  it('deletes every saved investigation across query pages and the graph connection, keeping other keys', async () => {
    for (let i = 1; i <= 7; i++) await kvs.set(`investigation:INC-${i}`, { mode: 'llm' });
    await kvs.set('graph:connection', { connectionId: 'c-1', name: 'n' });
    await kvs.set('change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1', { id: 'CHG-1' });
    await kvs.set('investigationx', { keep: true });

    const report = await cleanupBeforeUninstall(3);

    expect([...kvs.values.keys()].sort()).toEqual(['change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1', 'investigationx']);
    expect(report).toEqual({ investigationsDeleted: 7, seedRecordsDeleted: 0, connectionDeleted: true });
  });

  it('runs as the Forge handler, which is called with the trigger payload and the invocation context', async () => {
    await kvs.set('investigation:INC-1', { mode: 'llm' });
    const payload = { context: { cloudId: 'cloud', moduleKey: 'incident-memory-pre-uninstall' }, contextToken: 'token' };
    expect(await onPreUninstall(payload, { installContext: 'ari:cloud:jira::site/cloud' })).toEqual({ investigationsDeleted: 1, seedRecordsDeleted: 0, connectionDeleted: false });
    expect(kvs.values.size).toBe(0);
  });

  it('deletes the graph connection before any investigation, so a cleanup cut short still removes it', async () => {
    for (let i = 1; i <= 3; i++) await kvs.set(`investigation:INC-${i}`, { mode: 'llm' });
    await kvs.set('graph:connection', { connectionId: 'c-1', name: 'n' });
    const deleted: string[] = [];
    const deleteKey = kvs.delete.bind(kvs);
    kvs.delete = async (key: string) => {
      if (key.startsWith('investigation:') && deleted.some((k) => k.startsWith('investigation:'))) throw new Error('invocation timed out');
      deleted.push(key);
      await deleteKey(key);
    };

    await expect(cleanupBeforeUninstall(2)).rejects.toThrow('invocation timed out');

    expect(deleted).toEqual(['graph:connection', 'investigation:INC-1']);
    expect(kvs.values.has('graph:connection')).toBe(false);
  });

  it('deletes the demo loader records of created issues', async () => {
    await kvs.set('seed:created:KAN:INC-101', { key: 'KAN-7', createdAt: '2026-12-12T09:00:00.000Z' });
    await kvs.set('seed:created:OPS:live', { key: 'OPS-1', createdAt: '2026-12-12T09:00:00.000Z' });
    await kvs.set('change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1', { id: 'CHG-1' });
    expect(await cleanupBeforeUninstall(1)).toEqual({ investigationsDeleted: 0, seedRecordsDeleted: 2, connectionDeleted: false });
    expect([...kvs.values.keys()]).toEqual(['change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1']);
  });

  it('succeeds with nothing stored', async () => {
    expect(await cleanupBeforeUninstall(3)).toEqual({ investigationsDeleted: 0, seedRecordsDeleted: 0, connectionDeleted: false });
  });

  it('propagates storage errors', async () => {
    kvs.failWith = new Error('storage unavailable');
    await expect(cleanupBeforeUninstall(3)).rejects.toThrow('storage unavailable');
  });
});
